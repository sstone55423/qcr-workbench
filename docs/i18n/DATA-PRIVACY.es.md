# Privacidad de datos

> Traducción del original en inglés (`DATA-PRIVACY.md`); la versión en inglés es la autoritativa.

Fecha de entrada en vigor: 2026-12-27.

QCR Workbench está diseñado para que **tus datos de riesgo no puedan salir de
tu dispositivo sin una acción tuya**. Este documento es la declaración de
privacidad del sitio: el inventario completo de dónde viven los datos y de cada
ruta por la que pueden viajar.

Describe la app tal como está alojada en qcr-workbench.org. Una copia alojada
en otro lugar funciona igual en tu navegador, pero lo que registre su servidor
depende de quien la aloje.

## Quién es responsable

QCR Workbench y el sitio qcr-workbench.org están operados por Scott Thomas
Stone, en Estados Unidos. Para cualquier consulta o solicitud sobre privacidad,
escribe a support@qcr-workbench.org.

## Dónde viven los datos

| Datos | Ubicación | Protección |
|---|---|---|
| Proyectos, escenarios, estimaciones, tratamientos, instantáneas, registro de auditoría | IndexedDB del navegador | AES-GCM-256, clave derivada de tu contraseña (PBKDF2-SHA-256, 600 000 iteraciones, sal aleatoria). Los almacenes creados con versiones anteriores usan 250 000 iteraciones y siguen abriéndose. |
| Ajustes de la app, incluidas las claves de API de IA y tu idioma | El mismo almacén cifrado (registro `AppSettings`) | El mismo cifrado; nunca en localStorage ni en texto plano |
| Registro de almacenes (nombres de espacios de trabajo, pistas de contraseña opcionales, último almacén abierto) | localStorage | Sin cifrar. **No** contiene contraseñas ni datos de riesgo. Cualquiera que pueda usar este perfil del navegador puede leer una pista, así que nunca escribas en ella la propia contraseña. |
| Tema, minutos de bloqueo automático, progreso del tutorial, indicador de «bienvenida mostrada», hora de la última copia de seguridad, interruptor de las herramientas para asistentes en el navegador | localStorage | No es secreto |
| Correo opcional de la pantalla de bloqueo | localStorage | Se escribe **solo** si activas «mostrar en la pantalla de bloqueo»; se borra al desactivarlo |
| Carpeta elegida para las copias de seguridad | Una pequeña base de datos IndexedDB aparte | Sin cifrar. Es una referencia a la carpeta que elegiste, para que la siguiente copia vaya al mismo sitio. |
| Los archivos de la propia app y los archivos de los modelos de IA en el dispositivo | Caché del navegador | No es secreto. Sin datos de riesgo. Permiten que la app funcione sin conexión. |

La clave de cifrado derivada existe solo en memoria mientras la bóveda está
desbloqueada. Bloquear la bóveda (manualmente o mediante el bloqueo automático)
la descarta. **Una contraseña olvidada es irrecuperable** — no hay
restablecimiento, ni correo de recuperación, ni proveedor que pueda ayudarte.
Exporta copias de seguridad.

## Todas las rutas de red, de forma exhaustiva

Hay dos tipos de petición que ocurren sin que hagas clic, y ninguna lleva nada
sobre tu trabajo: la descarga de los archivos de la propia app y (en algunos
navegadores) un informe de error de red. Todo lo demás solo ocurre cuando tú lo
inicias.

### Al abrir la app

- **Los archivos de la app.** Tu navegador descarga la app desde el sitio,
  guarda una copia para que funcione sin conexión y, cuando la abres, comprueba
  en el sitio si hay una versión más reciente. Como en cualquier sitio web, el
  servidor ve tu dirección de red y el tipo de navegador mientras responde.
- **Qué registra el sitio alojado.** qcr-workbench.org funciona sobre
  Cloudflare. El sitio no establece cookies, no carga analítica ni scripts de
  terceros, y tiene desactivado el registro por petición, así que no guarda
  ningún registro de tu visita. La red de Cloudflare sigue gestionando cada
  petición, como debe hacer cualquier servidor.
- **Informes de error de red.** Si tu navegador no puede conectar con el sitio,
  puede enviar a Cloudflare un informe automático: la dirección de la página y
  el tipo de fallo. Es una función de Cloudflare (Network Error Logging), no
  algo que haga la app. Cloudflare afirma que no guarda tu dirección y que no
  comparte los informes.

### Llamadas a IA (opcional)

La IA está desactivada hasta que la configuras. Cuando pulsas una acción de IA,
la app envía un único prompt al único proveedor que elegiste. Nunca cambia a
otro proveedor por su cuenta.

El prompt contiene texto del escenario y cifras ya calculadas: el nombre, la
descripción, el activo, la amenaza y el efecto del escenario; sus supuestos;
los resultados calculados (pérdida esperada, estadísticas de la simulación,
economía de los tratamientos); y los nombres de sus tratamientos. Nunca
contiene el nombre del responsable del riesgo, tu contraseña, tus claves de
API, tu registro de auditoría ni nada de otros escenarios.

| Proveedor que elegiste | Adónde va el prompt |
|---|---|
| En el dispositivo: el modelo WebLLM integrado o la IA integrada de Chrome | A ninguna parte. El modelo se ejecuta en tu navegador. |
| Ollama local | A la dirección que indicaste, normalmente tu propio ordenador |
| Tu propia clave: Anthropic, OpenAI, Google Gemini, Alibaba Qwen, Cerebras | **Directamente desde tu navegador a ese proveedor**, autenticado con tu clave. El servidor de este sitio no interviene. |
| Cloudflare Workers AI (gratuito, sin clave; solo en el sitio alojado) | Al servidor de este sitio, que lo pasa al servicio de IA de Cloudflare y devuelve la respuesta |

**La opción gratuita de Cloudflare es la única ruta de IA que pasa por el
servidor de este sitio.** Solo se usa cuando la seleccionas como proveedor
activo, nunca de forma automática, y antes de su primer uso la app te pide que
confirmes lo que sigue. En cada petición el servidor:

- pasa el prompt al modelo (Llama 3.3 70B de Meta, ejecutado por Cloudflare) y
  devuelve la respuesta;
- no guarda copia del prompt ni de la respuesta, y no escribe ninguno de los
  dos en un registro;
- suma uno a un recuento diario de peticiones, que es una fecha y un número,
  sin nada sobre quién preguntó ni qué se preguntó;
- usa tu dirección de red para un recuento que dura alrededor de un minuto, con
  el fin de limitar las ráfagas. La dirección no se guarda.

Cloudflare afirma que no usa este contenido para entrenar modelos de IA y que
no conserva los prompts ni las respuestas una vez atendida la petición
(consulta su página de privacidad de Workers AI,
developers.cloudflare.com/workers-ai/platform/privacy). No tienes un acuerdo
propio con Cloudflare para esta opción, así que **no la uses para información
confidencial, regulada o personal**. Para eso, usa una opción en el dispositivo
o tu propio proveedor.

Quien opera el sitio puede desactivar esta opción para los visitantes del
Espacio Económico Europeo, el Reino Unido y Suiza. Donde está desactivada, la
app lo indica, y todas las demás opciones siguen funcionando.

### Descargas de modelos en el dispositivo (opcional)

- **Modelo WebLLM integrado**: sus archivos se descargan una vez desde Hugging
  Face y GitHub, y el navegador los guarda en caché.
- **IA integrada de Chrome**: Chrome descarga su propio modelo desde Google.

Son descargas hacia tu dispositivo. No se envía nada sobre tus escenarios.

### Asistentes de IA que tú conectas (opcional)

Ninguno de los dos se usa si no lo configuras; la guía de MCP, en Ayuda,
explica cómo hacerlo.

- **Herramientas remotas** (`/mcp`, solo en el sitio alojado): un asistente que
  conectes envía los números que le das al servidor de este sitio, que calcula
  y responde. El servidor no puede leer tu bóveda, no guarda nada y no registra
  nada de ello. Aplica a la dirección de quien llama el mismo límite de ráfagas
  de corta duración. Lo que conserve el asistente depende del asistente.
- **Herramientas en el navegador** (WebMCP, experimental): el agente de IA de
  tu propio navegador puede ejecutar los mismos cálculos en la página, listar
  los escenarios del proyecto abierto (nombre, responsable y pérdida esperada)
  y moverse entre los pasos. La app no envía esto a ninguna parte, pero el
  agente puede pasar lo que lee a su propio servicio de IA.

### Enlaces que pulsas

Ayuda y la pantalla de bloqueo tienen enlaces corrientes: el FAIR Institute,
GitHub, Ko-fi, ORCID y una dirección de correo de soporte. «Informar de un
problema» abre un borrador en tu propio programa de correo con tu descripción,
la versión de la app, tu idioma y el tipo de navegador. Lo envías tú.

### Nada más

La app no tiene telemetría, analítica, publicidad ni informes de errores
propios. Las tipografías de la interfaz (Inter, Source Serif 4) están
**alojadas en el propio paquete**, así que la página no hace ninguna petición a
Google Fonts ni a ningún otro tercero.

## Los datos personales que maneja este sitio

Tus datos de riesgo no están en esta lista, porque el sitio nunca los recibe.
El sitio solo maneja esto:

- **Tu dirección de red y el tipo de navegador**, para entregar la app. El
  sitio no conserva ninguno de los dos.
- **Tu dirección de red, cuando usas la IA gratuita o las herramientas
  remotas**, para limitar las ráfagas. Se cuenta durante alrededor de un minuto
  y luego se descarta.
- **El texto de un prompt enviado a través de la opción gratuita de
  Cloudflare**, para devolver una respuesta. No se conserva.
- **Un correo que decidas enviar a la dirección de soporte**, para
  responderte. Se conserva solo mientras dure el intercambio.

Según el Reglamento General de Protección de Datos (RGPD) de la UE y del Reino
Unido, la base jurídica de todo ello es el interés legítimo de quien opera el
sitio en prestar un servicio que has pedido y mantenerlo disponible (artículo
6(1)(f)).

Cloudflare, Inc. aloja el sitio y ejecuta el modelo de la IA gratuita, como
encargado del tratamiento conforme a su adenda de tratamiento de datos. Nadie
más recibe estos datos. Ninguno se vende, se comparte con fines publicitarios
ni se usa para elaborar perfiles, y no se toma ninguna decisión sobre ti por
medios automatizados.

Quien opera el sitio y Cloudflare están en Estados Unidos. Cloudflare se acoge
al Marco de Privacidad de Datos UE–EE. UU., con las cláusulas contractuales
tipo como respaldo.

## Tus derechos

Según el RGPD puedes pedir una copia de tus datos personales, pedir que se
corrijan o se eliminen, pedir que se limite su uso u oponerte a su uso. También
puedes presentar una reclamación ante la autoridad de protección de datos del
lugar donde vives. Como el sitio no conserva nada que te identifique,
normalmente no hay nada que entregar, corregir o eliminar, pero toda solicitud
enviada a la dirección anterior recibe respuesta en el plazo de un mes.

La app no está pensada para menores de 16 años y no pregunta la edad de nadie.

## California

El sitio no vende información personal ni la comparte con fines publicitarios.
A través de la app no recopila información de identificación personal: ni
nombres, ni direcciones de correo, ni cuentas. No te rastrea a lo largo del
tiempo ni en otros sitios, así que una señal «Do Not Track» o Global Privacy
Control no cambia nada: no hay nada que desactivar. Ningún tercero recopila
información sobre tu actividad a través de este sitio.

## Copias de seguridad y exportaciones

Las copias de seguridad y las exportaciones son archivos que se escriben donde
tú elijas, en tu propio dispositivo. La app no los sube a ninguna parte.

- **Copia cifrada** (recomendada): un archivo JSON cifrado con una contraseña
  que tú eliges (el mismo esquema PBKDF2 + AES-GCM). Lo contiene todo, incluidas
  las claves de API guardadas. Se puede guardar en cualquier sitio con
  seguridad.
- **Copia sin cifrar** (opcional, con advertencia): JSON en texto plano de
  todo, incluidas las claves de API guardadas. Se ofrece solo como salvaguarda
  de último recurso frente a una contraseña olvidada. Trátala como un archivo
  de contraseñas.
- **Informe (.md), registro de auditoría (.txt/.doc), CSV de escenarios**: en
  texto plano por naturaleza — ese es el sentido de la exportación. Compártelos
  de forma deliberada.

## Tus responsabilidades

- Elige una contraseña fuerte; es toda la frontera de seguridad.
- Si tus escenarios contienen información regulada, confidencial o personal,
  usa la IA en el dispositivo o ninguna IA, y gestiona las exportaciones en
  consecuencia. No envíes ese contenido a través de la opción gratuita de
  Cloudflare.
- En máquinas compartidas, usa el bloqueo automático (Configuración →
  Seguridad) y bloquea la bóveda al ausentarte.

## Cambios en esta declaración

La declaración vigente es siempre la que se muestra aquí y en
qcr-workbench.org/privacy. Cuando cambia de una forma que importa, cambia la
fecha de entrada en vigor que figura arriba, y el cambio queda registrado en el
historial público del proyecto en GitHub.

Para los detalles de ingeniería de seguridad (CSP, parámetros criptográficos,
encuadre regulatorio), consulta `SECURITY.md`.
