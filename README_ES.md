# Nébula AI — guía de instalación (Android)

Este ZIP contiene un **starter funcional** de Nébula AI. Interpreta frases en español con una API de IA y aplica acciones de moderación con comprobaciones y confirmación. No está conectado a tu servidor todavía: debes configurar tus propios IDs, tokens y claves.

## Importante antes de empezar

- Para funcionar 24/7 necesita un alojamiento en la nube. El teléfono puede estar apagado.
- El trabajador persistente de Render es de pago. Pide a un adulto de confianza que supervise cualquier cuenta, pago o clave API.
- Nunca compartas el token de Discord ni la clave API en chats, capturas o repositorios.
- No actives permisos de administrador completos para el bot. Dale solo los permisos indicados abajo.
- Las acciones sensibles (banear, desbanear, borrar mensajes y cambiar el rol) piden confirmación.
- Al llegar a 3 advertencias, Nébula avisa por DM a los moderadores configurados. **No banea automáticamente.**

## 1. Crear la aplicación y el bot

1. Abre https://discord.com/developers/applications
2. Pulsa **New Application** y ponle Nébula AI.
3. En **Bot**, crea el bot y copia el token. Guárdalo en privado.
4. En **Bot > Privileged Gateway Intents**, activa **Message Content Intent** y **Server Members Intent**.
5. En **OAuth2 > URL Generator**, selecciona `bot`.
6. Permisos recomendados: View Channels, Send Messages, Read Message History, Manage Messages, Ban Members, Manage Roles y Create Instant Invite.
7. Abre el enlace generado e invita el bot a tu servidor.
8. En la lista de roles del servidor, coloca el rol propio del bot por encima del rol que Nébula asignará como administrador, pero no por encima del propietario.

## 2. Obtener los IDs en Discord Android

1. Discord > Ajustes > Avanzado > activa **Modo desarrollador**.
2. Mantén pulsado el icono/nombre del servidor y copia su ID.
3. Abre el perfil del propietario, toca los tres puntos y elige **Copiar ID de usuario**.
4. Crea un rol llamado, por ejemplo, `Nebula Admin`. Configura sus permisos con cuidado y copia su ID.
5. Copia los IDs de los moderadores que recibirán el aviso de 3 advertencias.

## 3. Crear las claves privadas

Necesitas:
- Token del bot (Discord Developer Portal).
- ID de aplicación, ID del servidor, ID del propietario y del rol.
- Clave API de OpenAI para interpretar lenguaje natural.

La clave API puede generar cargos según el uso. Configúrala con supervisión de un adulto. No la pegues aquí ni la publiques en GitHub.

## 4. Configurar el proyecto

1. Sube el contenido del ZIP a un repositorio privado de GitHub.
2. En Render crea un **Background Worker** y conecta ese repositorio.
3. Build command: `npm install`
4. Start command: `npm start`
5. Añade las variables de `.env.example` en **Environment** de Render (sin subir un archivo `.env`).
6. Añade un disco persistente con mount path `/data` y configura `DATA_FILE=/data/warnings.json`.
7. Despliega el servicio.

**Coste:** un Background Worker de Render es un servicio de pago. Revisa el precio actual antes de activarlo. Un servicio web gratuito que se duerme no mantiene una conexión de bot 24/7.

## 5. Comandos de ejemplo

- `Nébula di hola`
- `Nébula advierte a @usuario por insultar a otro miembro`
- `Nébula banea a @usuario por spam` → pide `Nébula confirma`
- `Nébula desbanea al usuario ID_DE_DISCORD` → pide confirmación
- `Nébula borra el mensaje "frase exacta"` → pide confirmación
- `Nébula anuncia nuevo video: ya está publicado` → pide confirmación
- `Nébula dale admin a @usuario` → solo el propietario puede aprobarlo
- `Nébula quítale el admin a @usuario` → solo el propietario puede aprobarlo
- `Nébula quiénes son los admins?`

Para cancelar una acción pendiente: `Nébula cancela`.

## Límites y notas

- La orden para borrar mensajes busca una frase entre los últimos 100 mensajes del canal. Si encuentra más de una coincidencia, no borra ninguna y pide que seas más específico.
- Para desbanear, usa el ID numérico del usuario; no basta con escribir su nombre.
- El rol asignado por Nébula es el rol configurado en `ADMIN_ROLE_ID`; no crea permisos por sí solo.
- Los avisos privados de 3 advertencias se envían a los IDs listados en `MODERATOR_IDS`.
- Los avisos se guardan en el archivo indicado por `DATA_FILE`; el disco persistente es necesario en Render para no perderlos al reiniciar.
- El código es una base inicial. Pruébalo en un servidor de prueba antes de usarlo en tu comunidad.
