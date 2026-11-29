require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const OpenAI = require("openai");
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  PermissionsBitField
} = require("discord.js");

const required = [
  "DISCORD_TOKEN", "CLIENT_ID", "GUILD_ID", "OWNER_ID",
  "ADMIN_ROLE_ID", "OPENAI_API_KEY"
];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error("Faltan variables en .env:", missing.join(", "));
  process.exit(1);
}

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel, Partials.Message]
});

const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, "..", "data", "warnings.json");
const WARN_LIMIT = 3;
const pending = new Map();

function ensureStore() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify({}, null, 2));
}
function readStore() {
  ensureStore();
  try { return JSON.parse(fs.readFileSync(DATA_FILE, "utf8")); }
  catch { return {}; }
}
function writeStore(data) {
  ensureStore();
  const tmp = DATA_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, DATA_FILE);
}
function moderatorIds() {
  return (process.env.MODERATOR_IDS || "").split(",").map(x => x.trim()).filter(Boolean);
}
function isOwner(member) {
  return member && member.id === process.env.OWNER_ID;
}
function isAdmin(member) {
  if (!member) return false;
  return isOwner(member) || member.roles.cache.has(process.env.ADMIN_ROLE_ID);
}
function botCan(guild, permission) {
  const me = guild.members.me;
  return !!me && me.permissions.has(permission);
}
function cleanText(s, max = 1500) {
  return String(s || "").replace(/@everyone/g, "@ everyone").replace(/@here/g, "@ here").slice(0, max);
}
function userIdFromMessage(message) {
  return message.mentions.users.first()?.id || null;
}
function parseJson(content) {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("La IA no devolvió JSON válido.");
  return JSON.parse(content.slice(start, end + 1));
}

async function understand(text, mentionedUserId) {
  const response = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
    temperature: 0,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `Eres el intérprete de órdenes de un bot de Discord llamado Nébula. Convierte el mensaje en una intención JSON. No ejecutes nada ni inventes IDs. Devuelve SOLO un objeto JSON con estas claves:
{"action":"say|warn|ban|unban|delete_message|announce|grant_admin|revoke_admin|list_admins|unknown","target_id":null,"reason":null,"message":null,"message_fragment":null,"user_id":null}
Reglas:
- "di/hola/saluda" => say con message de respuesta.
- advertir/warnear => warn; target_id usa el ID mencionado si existe; reason es el motivo.
- banear => ban; target_id.
- desbanear => unban; user_id debe ser ID numérico si está escrito; no inventes IDs.
- borrar/eliminar un mensaje => delete_message; message_fragment es el texto que identifica el mensaje; target_id si se menciona autor.
- anunciar/publicar => announce; message contiene el anuncio.
- dar/quitar admin => grant_admin/revoke_admin; target_id.
- preguntar quiénes son los admins => list_admins.
- Si no queda clara la acción o faltan datos esenciales, action unknown.
- No conviertas preguntas generales en acciones de moderación.
- Nunca interpretes una petición de explicación como permiso para actuar.`
      },
      {
        role: "user",
        content: `Usuario mencionado detectado por Discord: ${mentionedUserId || "ninguno"}\nMensaje: ${text}`
      }
    ]
  });
  return parseJson(response.choices[0].message.content || "{}");
}

async function notifyModerators(guild, text) {
  const ids = moderatorIds();
  for (const id of ids) {
    try {
      const user = await client.users.fetch(id);
      await user.send(text);
    } catch (err) {
      console.warn(`No pude enviar DM al moderador ${id}:`, err.message);
    }
  }
}

async function sendWarnImage(embed) {
  const image = process.env.WARN_IMAGE_URL;
  if (image && /^https:\/\/\S+/i.test(image)) embed.setImage(image);
  return embed;
}

async function handleWarn(message, intent) {
  const targetId = intent.target_id || userIdFromMessage(message);
  const reason = cleanText(intent.reason, 500);
  if (!targetId || !reason) {
    return message.reply("Necesito que menciones al usuario y expliques el motivo de la advertencia.");
  }
  const member = await message.guild.members.fetch(targetId).catch(() => null);
  if (!member) return message.reply("No encuentro a ese usuario en este servidor.");
  if (targetId === message.author.id || targetId === client.user.id) {
    return message.reply("No puedo advertirte a ti mismo ni a mí.");
  }
  const db = readStore();
  const key = `${message.guild.id}:${targetId}`;
  db[key] ||= [];
  db[key].push({
    reason,
    moderatorId: message.author.id,
    at: new Date().toISOString()
  });
  writeStore(db);
  const count = db[key].length;
  const embed = await sendWarnImage(new EmbedBuilder()
    .setColor(0xE0A526)
    .setTitle("⚠️ Advertencia de Nébula")
    .setDescription(`**Usuario:** <@${targetId}>\n**Motivo:** ${reason}\n**Advertencias:** ${count}/${WARN_LIMIT}\n**Moderador:** <@${message.author.id}>`)
    .setTimestamp());
  await message.channel.send({ embeds: [embed] });
  try {
    await member.send(`Has recibido una advertencia en **${message.guild.name}**.\nMotivo: ${reason}\nAdvertencias: ${count}/${WARN_LIMIT}`);
  } catch {}
  if (count >= WARN_LIMIT) {
    await notifyModerators(message.guild,
      `🚨 **Nébula: revisión necesaria**\n${member.user.tag} (<@${targetId}>) alcanzó ${count} advertencias en **${message.guild.name}**.\nNo se aplicó un baneo automático. Revisen el caso y decidan manualmente si corresponde.`);
    await message.channel.send("🚨 El usuario llegó a 3 advertencias. He avisado por privado a los moderadores configurados. No se aplicó un baneo automático.");
  }
}

async function findMessage(message, intent) {
  const fragment = cleanText(intent.message_fragment, 200).trim();
  if (!fragment) return null;
  const fetched = await message.channel.messages.fetch({ limit: 100 });
  const matches = fetched.filter(m =>
    !m.author.bot &&
    m.id !== message.id &&
    m.content.toLowerCase().includes(fragment.toLowerCase()) &&
    (!intent.target_id || m.author.id === intent.target_id)
  );
  if (matches.size !== 1) return { ambiguous: true, count: matches.size };
  return matches.first();
}

async function executeAction(message, intent) {
  const guild = message.guild;
  const actor = message.member;
  const targetId = intent.target_id || userIdFromMessage(message);

  if (intent.action === "say") {
    return message.reply(cleanText(intent.message || "¡Hola! Soy Nébula AI."));
  }
  if (intent.action === "list_admins") {
    const role = guild.roles.cache.get(process.env.ADMIN_ROLE_ID);
    const members = role ? role.members.map(m => `<@${m.id}>`).join(", ") : "No pude encontrar el rol configurado.";
    return message.reply(`**Administradores configurados:** ${members || "Ninguno"}\n**Propietario:** <@${process.env.OWNER_ID}>`);
  }

  if (!isAdmin(actor)) return message.reply("No tienes permiso para darme órdenes de moderación.");
  if (intent.action === "warn") return handleWarn(message, intent);

  if (intent.action === "unknown") {
    return message.reply("No entendí bien la orden. Prueba: «Nébula advierte a @usuario por motivo».");
  }

  if (intent.action === "unban") {
    const id = String(intent.user_id || "").match(/\d{17,20}/)?.[0];
    if (!id) return message.reply("Para desbanear, necesito el ID numérico de Discord del usuario.");
    return askConfirmation(message, { action: "unban", user_id: id }, `desbanear al usuario con ID ${id}`);
  }

  if (intent.action === "ban") {
    if (!targetId) return message.reply("Menciona al usuario que quieres banear.");
    if (targetId === guild.ownerId || targetId === message.author.id) return message.reply("No puedo banear al propietario del servidor ni a quien emite la orden.");
    return askConfirmation(message, { action: "ban", target_id: targetId, reason: cleanText(intent.reason || "Incumplimiento de las normas", 400) }, `banear a <@${targetId}>`);
  }

  if (intent.action === "delete_message") {
    const found = await findMessage(message, intent);
    if (!found) return message.reply("Indica una frase del mensaje que quieres borrar.");
    if (found.ambiguous) return message.reply(found.count === 0 ? "No encontré un mensaje que coincida. Prueba con una frase más exacta." : `Encontré ${found.count} mensajes. Sé más específico para no borrar el equivocado.`);
    return askConfirmation(message, { action: "delete_message", message_id: found.id, channel_id: message.channel.id }, `borrar el mensaje de ${found.author.tag}`);
  }

  if (intent.action === "announce") {
    const content = cleanText(intent.message, 1800);
    if (!content) return message.reply("Dime qué quieres anunciar.");
    return askConfirmation(message, { action: "announce", content }, "publicar este anuncio (sin mencionar a todos)");
  }

  if (intent.action === "grant_admin" || intent.action === "revoke_admin") {
    if (!isOwner(actor)) return message.reply("Solo el propietario del servidor puede dar o quitar el rol de administrador.");
    if (!targetId) return message.reply("Menciona al usuario.");
    return askConfirmation(message, { action: intent.action, target_id: targetId }, `${intent.action === "grant_admin" ? "dar" : "quitar"} el rol configurado a <@${targetId}>`);
  }

  return message.reply("No pude procesar esa orden.");
}

async function askConfirmation(message, action, description) {
  const key = `${message.guild.id}:${message.author.id}`;
  pending.set(key, { action, created: Date.now(), channelId: message.channel.id });
  return message.reply(`Vas a **${description}**.\nResponde **Nébula confirma** en los próximos 60 segundos para continuar, o **Nébula cancela** para anularlo.`);
}

async function confirmPending(message, cancel = false) {
  const key = `${message.guild.id}:${message.author.id}`;
  const item = pending.get(key);
  if (!item) return message.reply("No tienes ninguna acción pendiente.");
  if (Date.now() - item.created > 60000) {
    pending.delete(key);
    return message.reply("La confirmación caducó. Vuelve a dar la orden.");
  }
  pending.delete(key);
  if (cancel) return message.reply("Acción cancelada.");
  const a = item.action;
  const botMember = message.guild.members.me;
  try {
    if (a.action === "ban") {
      if (!botCan(message.guild, PermissionsBitField.Flags.BanMembers)) return message.reply("Me falta el permiso Ban Members.");
      const target = await message.guild.members.fetch(a.target_id).catch(() => null);
      if (!target) return message.reply("No encuentro al usuario en el servidor.");
      if (target.roles.highest.position >= botMember.roles.highest.position) return message.reply("No puedo banear a ese usuario por la jerarquía de roles.");
      await target.ban({ reason: `${a.reason} | Ejecutado por ${message.author.tag}` });
      return message.channel.send(`🔨 <@${a.target_id}> ha sido baneado. Motivo: ${a.reason}`);
    }
    if (a.action === "unban") {
      if (!botCan(message.guild, PermissionsBitField.Flags.BanMembers)) return message.reply("Me falta el permiso Ban Members.");
      await message.guild.members.unban(a.user_id, `Desbaneo solicitado por ${message.author.tag}`);
      await message.channel.send(`✅ El usuario con ID ${a.user_id} ha sido desbaneado.`);
      try {
        const user = await client.users.fetch(a.user_id);
        const invite = await message.channel.createInvite({ maxAge: 86400, maxUses: 1, unique: true, reason: "Invitación tras desbaneo" });
        await user.send(`Has sido desbaneado de **${message.guild.name}**. Ya puedes volver a entrar si lo deseas: ${invite.url}`);
      } catch {
        await message.channel.send("No pude enviarle el mensaje privado o crear una invitación. Contacten al usuario por otro medio.");
      }
      return;
    }
    if (a.action === "delete_message") {
      if (!botCan(message.guild, PermissionsBitField.Flags.ManageMessages)) return message.reply("Me falta el permiso Manage Messages.");
      const channel = await message.guild.channels.fetch(a.channel_id);
      const target = await channel.messages.fetch(a.message_id);
      await target.delete();
      return message.channel.send("🧹 Mensaje eliminado por incumplir las normas.");
    }
    if (a.action === "announce") {
      return message.channel.send({ content: `${a.mention_everyone ? "@everyone\\n" : ""}📢 **ANUNCIO**\\n${a.content}`, allowedMentions: { parse: a.mention_everyone ? ["everyone"] : [] } });
    }
    if (a.action === "grant_admin" || a.action === "revoke_admin") {
      if (!isOwner(message.member)) return message.reply("Solo el propietario puede cambiar este rol.");
      const role = await message.guild.roles.fetch(process.env.ADMIN_ROLE_ID);
      if (!role) return message.reply("No encuentro ADMIN_ROLE_ID. Configura el rol primero.");
      if (role.managed || role.position >= botMember.roles.highest.position) return message.reply("El rol configurado está por encima de mi rol o está gestionado. Reordena los roles.");
      const member = await message.guild.members.fetch(a.target_id);
      if (a.action === "grant_admin") await member.roles.add(role, `Rol asignado por el propietario ${message.author.tag}`);
      else await member.roles.remove(role, `Rol retirado por el propietario ${message.author.tag}`);
      return message.channel.send(`✅ Rol de administrador ${a.action === "grant_admin" ? "concedido a" : "retirado de"} <@${a.target_id}>.`);
    }
  } catch (err) {
    console.error(err);
    return message.reply(`No pude completar la acción: ${err.message}`);
  }
}

client.once("ready", () => {
  console.log(`Nébula AI está en línea como ${client.user.tag}`);
});

client.on("messageCreate", async (message) => {
  if (!message.guild || message.author.bot) return;
  const text = message.content.trim();
  if (!/^nebula\b|^nébula\b/i.test(text)) return;

  const lower = text.toLowerCase();
  if (/^né?bula\s+confirma\b/i.test(text)) {
    if (isAdmin(message.member)) return confirmPending(message);
    return message.reply("No tienes permiso para confirmar acciones de moderación.");
  }
  if (/^né?bula\s+cancela\b/i.test(text)) {
    if (isAdmin(message.member)) return confirmPending(message, true);
    return message.reply("No tienes permiso para cancelar acciones de moderación.");
  }

  try {
    const intent = await understand(text, userIdFromMessage(message));
    await executeAction(message, intent);
  } catch (err) {
    console.error("Error procesando orden:", err);
    await message.reply("Tuve un problema al entender esa orden. Inténtalo otra vez o usa una frase más clara.");
  }
});

client.login(process.env.DISCORD_TOKEN);
