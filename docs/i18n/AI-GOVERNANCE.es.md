# Gobernanza de IA

> Traducción del original en inglés (`AI-GOVERNANCE.md`); la versión en inglés es la autoritativa.

QCR Workbench puede usar modelos de IA de forma opcional. Bajo el encuadre del
NIST AI RMF, la ISO/IEC 42001 y el EU AI Act, esta aplicación es un
**implementador** («deployer») de modelos de propósito general de terceros, no
un proveedor: no incluye ningún modelo y no entrena nada, y el usuario elige
cada modelo que se usa. Con la mayoría de los proveedores, el usuario aporta
además las credenciales. La única excepción es la opción gratuita del sitio
alojado, en la que quien opera el sitio pone a disposición un modelo de
terceros sin clave (principio 5).

## Principios (aplicados en el código, no solo como política)

1. **La IA nunca hace las cuentas.** Cada resultado cuantitativo —
   descomposición FAIR, pérdida esperada, estadísticas de Monte Carlo,
   economía de los tratamientos — se calcula de forma determinista en
   `src/lib/qcr/`. Los prompts de IA *incrustan* las cifras ya calculadas
   (`src/lib/qcr/aiFeatures.js`) e instruyen al modelo para que no invente ni
   recalcule números. Una caída de la IA no cambia nada del análisis.
2. **Humano en el circuito para todo lo que entra en el modelo.** Los supuestos
   de alcance sugeridos por la IA se presentan en espera en la interfaz y
   entran en el escenario solo cuando el usuario acepta cada uno
   individualmente. La narrativa de IA es un borrador etiquetado adjunto al
   informe; nunca modifica estimaciones, resultados ni el alcance del
   escenario.
3. **Transparencia y procedencia** (patrón del Art. 50 del EU AI Act). Cada
   salida de IA se muestra con un aviso explícito de divulgación de IA; el
   proveedor, el modelo y la marca de tiempo se estampan en la narrativa
   guardada, se muestran en la interfaz, se escriben en el registro de
   auditoría y se incluyen en el bloque de divulgación del informe descargado.
4. **Detección de obsolescencia.** La narrativa guarda un hash de los datos de
   entrada con los que se redactó; si el modelo o los supuestos cambian
   después, la interfaz marca la narrativa como obsoleta hasta que se redacte
   de nuevo (y las ediciones de las estimaciones FAIR la borran directamente).
5. **Privacidad por arquitectura.** Con la clave del propio usuario, las
   llamadas de IA van directamente desde el navegador al proveedor elegido por
   el usuario — sin proxy, sin intermediarios, sin capa de registro. Las
   opciones totalmente locales (WebLLM sobre WebGPU, la IA integrada de Chrome,
   Ollama local) son de primera clase y mantienen todo el contenido en el
   dispositivo. En el sitio alojado existe una excepción que hay que elegir
   expresamente: la opción gratuita y sin clave de Cloudflare Workers AI envía
   el prompt a Cloudflare a través del servidor del propio sitio. Ese servidor
   no guarda copia del prompt ni de la respuesta y no registra ninguno de los
   dos. La app pide al usuario que lo confirme antes del primer uso de la
   opción, y quien opera el sitio puede desactivarla para los visitantes de
   Europa. Ningún prompt, a ningún proveedor, lleva el nombre del responsable
   del riesgo. Consulta `DATA-PRIVACY.md`.
6. **Sin desvíos silenciosos.** El proveedor que el usuario elige se usa o la
   llamada falla; la app nunca recurre a otro, de modo que un prompt no puede
   ir a un lugar que el usuario no eligió. En «Auto», la app usa el primer
   proveedor que el usuario haya configurado, y nunca elige la opción gratuita
   de Cloudflare.
7. **Auditabilidad.** Cada generación de IA escribe un `AuditEvent` (categoría
   `ai`) que nombra al proveedor, de modo que un revisor pueda reconstruir qué
   partes tuvieron asistencia de IA.

## Para qué se usa la IA

| Función | Datos enviados | Tratamiento de la salida |
|---|---|---|
| Borrador de narrativa ejecutiva | Texto de alcance del escenario + cifras calculadas | Se guarda con procedencia + hash de las entradas; se muestra con divulgación; se añade a la exportación del informe bajo un encabezado explícito de divulgación |
| Sugerencias de supuestos | Texto de alcance del escenario + supuestos existentes + escenarios de ejemplo similares recuperados (contenido de referencia incluido en la app) | En espera; cada sugerencia requiere la aceptación explícita del usuario |
| Sugerencias de tratamientos | Texto de alcance del escenario + cifras base calculadas + nombres de tratamientos existentes + entradas recuperadas del catálogo de controles (contenido de referencia incluido en la app) | En espera; aceptar una sugerencia la abre precargada en el formulario de tratamiento para que el analista la revise, la ajuste y la guarde explícitamente (con registro de auditoría); la economía del tratamiento se recalcula siempre de forma determinista a partir de lo guardado |
| Prueba de conexión (Configuración) | Una frase de prueba fija; sin contenido del escenario | Muestra si el proveedor respondió; no se guarda nada |

Los prompts de sugerencias se fundamentan mediante la recuperación de contenido
de referencia **incluido en la app** (escenarios de ejemplo y un catálogo de
controles curado con rangos de eficacia típicos — heurísticas de planificación,
no mediciones). La recuperación es una coincidencia léxica determinista en el
navegador: no se llama a ningún servicio de conocimiento externo, no sale nada
más del dispositivo y el texto recuperado llega al modelo solo dentro del mismo
prompt iniciado por el usuario. Esta fundamentación no cambia las reglas
anteriores — los números propuestos siguen siendo borradores hasta que una
persona los revisa y los guarda.

## Para qué **no** se usa la IA

- Estimar o modificar los cinco factores FAIR
- Ningún cálculo, simulación o comparación
- Nada automático ni programado — cada llamada de IA es un clic del usuario

## Asistentes de IA que usan el Workbench (MCP)

El Workbench también ofrece sus cálculos como herramientas que un asistente de
IA externo puede llamar: un servidor MCP remoto en el sitio alojado y
herramientas WebMCP experimentales en el navegador. Es el principio 1 visto
desde el otro lado. El asistente aporta los datos de entrada y recibe cifras
calculadas por las mismas funciones deterministas que usa la app, así que nunca
tiene que estimar un número por su cuenta.

- Las herramientas remotas son cálculos puros. No pueden leer ni cambiar nada
  de lo que el usuario tiene guardado.
- Las herramientas en el navegador también pueden listar los escenarios del
  proyecto abierto y moverse entre los pasos. No pueden cambiar una estimación
  ni guardar nada.
- Ninguna de las dos se usa a menos que el usuario conecte un asistente o
  active las herramientas en el navegador.

## Riesgos residuales que el usuario acepta

- **Error del modelo**: las narrativas pueden caracterizar mal los resultados
  calculados; el aviso de divulgación lo advierte, y los números de las tablas
  del informe siguen siendo los autoritativos. Lo mismo vale para lo que un
  asistente conectado diga sobre las cifras que devuelven las herramientas.
- **Exposición al proveedor**: usar un proveedor en la nube envía el texto del
  escenario a ese proveedor bajo el acuerdo propio del usuario con él. La
  opción gratuita de Cloudflare no tiene tal acuerdo: el texto pasa por el
  servidor del sitio alojado hasta Cloudflare, bajo la cuenta de quien opera el
  sitio. El contenido regulado, confidencial o personal debería usar las
  opciones en el dispositivo.
- **Servicio gratuito compartido**: la opción gratuita tiene una cuota diaria
  compartida por todos los visitantes y puede estar ocupada o agotada. Ninguna
  parte del análisis depende de ella.
