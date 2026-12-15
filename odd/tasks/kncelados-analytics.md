# KNCELADOS Analytics — dashboard privado de estadísticas sociales

- **Feature**: `kncelados-analytics`
- **Rama**: `feature/kncelados-analytics` (creada desde `master`)
- **Objetivo**: dashboard privado en `kncelados.com/analytics` para la agencia de representación, con acceso por contraseña única, diseño de la imagen de referencia y datos reales por API en fases posteriores.

## Specs

S1. Integración en la web existente sin tocar lo público:
> «Implementa el dashboard en kncelados.com/analytics.»
> «No añadas enlaces al dashboard en la navegación pública.»
> «Evita su indexación en buscadores.»
> «Prioriza soluciones gratuitas y APIs oficiales.»
> «No contrates servicios de pago sin consultarme.»

S2. Pantalla de acceso y seguridad:
> «Al acceder a /analytics debe aparecer una pantalla de acceso minimalista con los siguientes elementos: Logotipo original de KNCELADOS. Título «Acceso privado». Campo de contraseña. Icono para mostrar u ocultar la contraseña. Botón «Acceder». Mensaje de error si la contraseña es incorrecta.»
> «No quiero registros, nombres de usuario, correos electrónicos ni recuperación de contraseña.»
> «Validación exclusivamente en el servidor.»
> «Almacenar el hash de la contraseña mediante Argon2id o bcrypt.»
> «Configuración mediante variables de entorno.»
> «Nunca incluir credenciales en el frontend ni en el repositorio.»
> «Sesiones seguras mediante cookies HttpOnly, Secure y SameSite. Duración de sesión de 7 días. Limitación de intentos de acceso. Botón para cerrar sesión. Proteger todas las rutas y endpoints de estadísticas. Impedir que las respuestas privadas se almacenen en cachés públicas.»
> «Permitir cambiar la contraseña e invalidar todas las sesiones anteriores de manera sencilla. Documentar el procedimiento para cambiarla.»
> «La agencia tendrá exclusivamente permisos de lectura.»

S3. Diseño visual (imagen de referencia adjunta):
> «Fondo general: #03030A — Cabecera: #080A16 — Tarjetas: #101426 — Bordes: #252B40 — Texto principal: #F5F7FA — Texto secundario: #A0A8BD — Acento corporativo: rojo original de KNCELADOS. — Crecimiento positivo: #43E89B — Crecimiento negativo: #FF647C — Gráficas principales: #8985FF — Gráficas secundarias: #38BDF8 — Acento adicional: #FFB547»
> «Google Sans Variable, aprovechando la de la web actual. Logotipo original de KNCELADOS. Título principal de 24-28 px. Títulos de secciones de 18-20 px. Textos generales de 14-16 px. Cifras destacadas de 28-34 px. Utilizar cifras tabulares para facilitar la comparación. Bordes redondeados de 12-16 px. Bordes finos y discretos. Espaciado consistente basado en múltiplos de 8. Ancho máximo del contenido de 1440 px. Márgenes laterales generosos. Sin menú lateral. Sin grandes titulares publicitarios. Sin sombras exageradas, efectos neón ni elementos decorativos innecesarios. Microinteracciones suaves de 150-200 ms.»
> «Debe funcionar perfectamente en escritorio, tablet y móvil.»

S4. Cabecera:
> «A la izquierda: Logotipo original de KNCELADOS. Separador vertical. Texto «Analítica». A la derecha: Indicador de última actualización. Icono de candado y texto «Solo lectura». Botón de cerrar sesión.»

S5. Selector de periodo:
> «Últimos 7 días. Últimos 30 días (por defecto). Últimos 90 días. Periodo personalizado.»
> «Mostrar las fechas exactas del periodo seleccionado.»
> «Comparar los resultados con el periodo inmediatamente anterior de la misma duración.»
> «Utilizar formato numérico español y zona horaria Europe/Madrid.»

S6. Resumen general (4 tarjetas):
> «Seguidores totales — Suma de seguidores y suscriptores de las plataformas disponibles. Indicar que puede haber usuarios repetidos entre plataformas. Nuevos seguidores — Crecimiento neto durante el periodo seleccionado. Visualizaciones de vídeo — Total de visualizaciones de vídeo durante el periodo. Separar las escuchas de audio de Spotify. Publicaciones — Número total de contenidos publicados durante el periodo.»
> «Cada tarjeta incluirá: Nombre de la métrica. Cifra principal. Variación porcentual respecto al periodo anterior. Flecha de tendencia. Minigráfica de evolución real (sparkline). Tooltip explicativo. Utilizar colores diferentes para cada minigráfica, como en la imagen adjunta.»

S7. Tabla de plataformas:
> «Crear una tabla central con las cinco plataformas: 1. Instagram 2. TikTok 3. YouTube 4. Facebook 5. Spotify»
> «Columnas: Logotipo oficial y nombre de la plataforma. Seguidores o suscriptores. Crecimiento porcentual. Reproducciones. Alcance. Publicaciones. Flecha para consultar el detalle.»
> «Permitir ordenar la tabla por cada métrica.»
> «Cuando una plataforma no facilite determinada métrica, mostrar un guion largo (—) con un tooltip explicativo. Nunca sustituir información no disponible por un cero.»

S8. Detalle por plataforma (vista dentro del dashboard, mismo periodo, solo métricas disponibles):
> «Instagram: Seguidores. Crecimiento. Visualizaciones. Cuentas alcanzadas. Interacciones. Me gusta. Comentarios. Compartidos. Guardados. Visitas al perfil. Rendimiento de Reels. Rendimiento de Stories. Engagement.»
> «TikTok: Seguidores. Crecimiento. Visualizaciones. Visitas al perfil. Me gusta. Comentarios. Compartidos. Tiempo medio de visualización. Porcentaje de finalización. Engagement.»
> «YouTube: Suscriptores. Nuevos suscriptores. Visualizaciones. Horas de reproducción. Duración media de visualización. Impresiones. CTR de miniaturas. Retención de audiencia. Me gusta y comentarios. Separar claramente los Shorts de los episodios completos.»
> «Facebook: Seguidores. Crecimiento. Alcance. Visualizaciones. Interacciones. Reacciones. Comentarios. Compartidos. Rendimiento de Reels.»
> «Spotify: Seguidores. Oyentes. Reproducciones. Horas de consumo. Rendimiento por episodio. Retención. Evolución de audiencia.»
> «Investigar específicamente las posibilidades de Spotify for Creators y las estadísticas de podcast.»

S9. Gráficas:
> «Evolución de seguidores — Gráfica de líneas con área de relleno sutil. Evolución diaria. Selector de plataforma o todas. Tooltip con fecha y cifra exacta.»
> «Evolución de visualizaciones — Gráfica de barras verticales. Visualizaciones diarias. Selector de plataforma. Tooltip con información detallada.»
> «Utiliza una librería compatible con el proyecto existente, como Recharts, Chart.js o Apache ECharts.»

S10. Publicaciones destacadas:
> «Cada publicación mostrará: Miniatura original. Plataforma. Título o descripción abreviada. Fecha de publicación. Tipo de contenido. Visualizaciones. Me gusta. Comentarios. Compartidos. Engagement, cuando esté disponible. Enlace a la publicación original.»
> «Permitir filtrar por plataforma y ordenar por rendimiento o fecha de publicación. Mostrar inicialmente las 5 mejores publicaciones y permitir consultar el resto mediante «Ver todas».»

S11. Audiencia y demografía:
> «Incluir una sección desplegable (...): Distribución por género. Distribución por franjas de edad. Principales países. Principales ciudades. Porcentaje de audiencia española. Utilizar gráficas de barras horizontales y gráficos de anillo cuando sean apropiados. Mostrar los datos por plataforma, respetando las limitaciones y umbrales de privacidad de cada API. No inventar distribuciones demográficas agregadas.»

S12. Integraciones oficiales:
> «Investiga e implementa las conexiones oficiales disponibles: Instagram Graph API. Facebook Graph API / Page Insights. TikTok for Developers y TikTok API for Business, según proceda. YouTube Data API. YouTube Analytics API. Spotify for Creators y opciones oficiales disponibles para podcast.»
> «Para las plataformas que no permitan automatización completa, prepara una alternativa de importación manual mediante CSV desde una utilidad privada de administración inaccesible para la agencia.»
> «No utilices scraping, automatizaciones de inicio de sesión ni contraseñas de nuestras redes sociales.»

S13. Almacenamiento y actualización:
> «Actualización automática cada 24 horas. Tareas programadas en el servidor. Almacenamiento de métricas diarias. Actualización de estadísticas de publicaciones anteriores. Renovación automática de tokens cuando sea posible. Protección de tokens y secretos en el servidor. Control de errores y reintentos. Evitar registros duplicados. Respetar las políticas de conservación de datos de cada API.»
> «El dashboard debe consultar nuestra base de datos para evitar consumir llamadas a las APIs cada vez que la agencia acceda. Si falla una integración, conservar los últimos datos válidos permitidos e indicar cuándo se actualizaron. Mostrar el estado de actualización de cada plataforma.»

S14. Integridad de los datos:
> «No inventar datos. No generar históricos ficticios. No confundir alcance con impresiones. No sumar alcances diarios como si fueran usuarios únicos. No presentar seguidores agregados como personas únicas. Diferenciar reproducciones de vídeo y escuchas de audio. Identificar las métricas que tengan cobertura parcial. Explicar mediante tooltips cómo se calcula cada indicador. No calcular variaciones cuando falte el periodo de comparación.»

S15. Fases y modo demo:
> «FASE 1 — Auditoría (...) Entrega una tabla de viabilidad indicando métricas, permisos, costes y limitaciones reales.»
> «FASE 2 — Interfaz (...) Utiliza datos ficticios realistas exclusivamente en un modo de demostración claramente identificado.»
> «FASE 3 — Acceso privado (...) protege tanto el frontend como el backend.»
> «FASE 4 — Integraciones (...) Guíame paso a paso para obtener las credenciales y permisos que requieran mi intervención.»
> «FASE 5 — Automatización y producción (...) Desactiva completamente los datos de demostración en producción.»

S16. Entrega:
> «Dashboard funcional. Acceso protegido mediante contraseña. Código integrado en el proyecto. Archivo .env.example sin credenciales reales. Documentación de instalación. Instrucciones para cambiar la contraseña. Instrucciones para conectar cada plataforma. Documentación de las tareas automáticas. Relación de métricas disponibles y pendientes. Pruebas de acceso no autorizado y de funcionamiento.»

## Tasks

| ID | Tarea | Specs | Ruta | Commit | Estado |
|---|---|---|---|---|---|
| T1 | Auditoría de viabilidad de las 5 integraciones → `docs/research/analytics-integraciones.md` | S1, S12, S15 | padre | 9372469 | hecho |
| T2 | Capa de datos del dashboard: tipos de métricas, disponibilidad por plataforma, periodos/comparación es-ES Europe/Madrid, tooltips de cálculo + tests | S5, S7, S14 | padre | 18157ec | hecho |
| T3 | Generador determinista de datos de demostración (aislado, desactivable en producción) | S15 | padre | 18157ec | hecho |
| T4 | Autenticación por contraseña: hash bcrypt, cookie firmada 7d, ratelimit, endpoints, middleware, script de hash, docs + tests | S2, S16 | writer | 16d7329 | hecho (variables pendientes de que el usuario las añada al fichero de ejemplo) |
| T5 | UI privada: layout, cabecera, selector de periodo, 4 tarjetas resumen con sparklines | S3, S4, S5, S6 | writer | 5adf4b1 | hecho |
| T6 | Tabla de plataformas ordenable + vista de detalle por plataforma | S7, S8 | writer | 5adf4b1 | hecho |
| T7 | Gráficas (evolución de seguidores + visualizaciones) con Chart.js | S9 | writer | 5adf4b1 | hecho |
| T8 | Publicaciones destacadas con filtros y «Ver todas» | S10 | writer | 5adf4b1 | hecho |
| T9 | Audiencia y demografía desplegable | S11 | writer | 5adf4b1 | hecho |
| T10 | Responsive, noindex, exclusión sitemap, build + `astro check` | S1, S3, S15 | padre | 520ca72 | hecho (revisión visual en navegador no disponible; ver L3) |
| T11 | Documentación: instalación, cambio de contraseña, tareas, métricas, pruebas | S16 | writer | 9372469 | hecho |
| T12 | Verificación independiente (riesgos seguridad y dependencias) | S2 | verifier | — | hecho: S2 e item 5 MET (ver L3) |

## Log

L1 (usuario, verbatim):
> # PROYECTO — KNCELADOS Analytics
>
> Quiero desarrollar un dashboard privado de estadísticas de las redes sociales del podcast KNCELADOS, integrado dentro de nuestra web actual kncelados.com.
>
> La herramienta estará destinada a nuestra agencia de representación, para que pueda consultar nuestras estadísticas en cualquier momento sin tener acceso directo a nuestras cuentas sociales.
>
> La prioridad es la sencillez, la calidad visual, la automatización y el mínimo coste de mantenimiento.
>
> ## 1. Integración
>
> Antes de empezar, analiza la arquitectura actual del proyecto, sus tecnologías, alojamiento, dependencias y sistema de estilos.
>
> - Respeta la arquitectura existente.
> - Reutiliza componentes y recursos cuando sea conveniente.
> - No modifiques el diseño ni el funcionamiento de la web pública.
> - Implementa el dashboard en kncelados.com/analytics.
> - No añadas enlaces al dashboard en la navegación pública.
> - Evita su indexación en buscadores.
> - Prioriza soluciones gratuitas y APIs oficiales.
> - No contrates servicios de pago sin consultarme.
>
> ## 2. Acceso privado mediante contraseña
>
> Al acceder a /analytics debe aparecer una pantalla de acceso minimalista con los siguientes elementos:
>
> - Logotipo original de KNCELADOS.
> - Título «Acceso privado».
> - Campo de contraseña.
> - Icono para mostrar u ocultar la contraseña.
> - Botón «Acceder».
> - Mensaje de error si la contraseña es incorrecta.
>
> No quiero registros, nombres de usuario, correos electrónicos ni recuperación de contraseña.
>
> Existirá una única contraseña que proporcionaré personalmente a la agencia.
>
> Requisitos técnicos:
>
> - Validación exclusivamente en el servidor.
> - Almacenar el hash de la contraseña mediante Argon2id o bcrypt.
> - Configuración mediante variables de entorno.
> - Nunca incluir credenciales en el frontend ni en el repositorio.
> - Sesiones seguras mediante cookies HttpOnly, Secure y SameSite.
> - Duración de sesión de 7 días.
> - Limitación de intentos de acceso.
> - Botón para cerrar sesión.
> - Proteger todas las rutas y endpoints de estadísticas.
> - Impedir que las respuestas privadas se almacenen en cachés públicas.
> - Permitir cambiar la contraseña e invalidar todas las sesiones anteriores de manera sencilla.
> - Documentar el procedimiento para cambiarla.
>
> La agencia tendrá exclusivamente permisos de lectura.
>
> No podrá conectar cuentas, modificar datos, publicar contenido ni acceder a las credenciales de las plataformas.
>
> ## 3. Diseño visual
>
> Utiliza la imagen adjunta como referencia visual principal. Quiero que reproduzcas su estética con la máxima fidelidad posible.
>
> El resultado debe parecer una herramienta profesional de analítica digital, elegante, moderna y fácil de consultar.
>
> ### Paleta orientativa
>
> - Fondo general: #03030A
> - Cabecera: #080A16
> - Tarjetas: #101426
> - Bordes: #252B40
> - Texto principal: #F5F7FA
> - Texto secundario: #A0A8BD
> - Acento corporativo: rojo original de KNCELADOS.
> - Crecimiento positivo: #43E89B
> - Crecimiento negativo: #FF647C
> - Gráficas principales: #8985FF
> - Gráficas secundarias: #38BDF8
> - Acento adicional: #FFB547
>
> ### Tipografía y composición
>
> - Google Sans Variable, aprovechando la de la web actual.
> - Logotipo original de KNCELADOS.
> - Título principal de 24-28 px.
> - Títulos de secciones de 18-20 px.
> - Textos generales de 14-16 px.
> - Cifras destacadas de 28-34 px.
> - Utilizar cifras tabulares para facilitar la comparación.
> - Bordes redondeados de 12-16 px.
> - Bordes finos y discretos.
> - Espaciado consistente basado en múltiplos de 8.
> - Ancho máximo del contenido de 1440 px.
> - Márgenes laterales generosos.
> - Sin menú lateral.
> - Sin grandes titulares publicitarios.
> - Sin sombras exageradas, efectos neón ni elementos decorativos innecesarios.
> - Microinteracciones suaves de 150-200 ms.
>
> Debe funcionar perfectamente en escritorio, tablet y móvil.
>
> ## 4. Cabecera
>
> A la izquierda:
>
> - Logotipo original de KNCELADOS.
> - Separador vertical.
> - Texto «Analítica».
>
> A la derecha:
>
> - Indicador de última actualización.
> - Icono de candado y texto «Solo lectura».
> - Botón de cerrar sesión.
>
> ## 5. Selector de periodo
>
> Incluir un selector global que permita consultar:
>
> - Últimos 7 días.
> - Últimos 30 días (por defecto).
> - Últimos 90 días.
> - Periodo personalizado.
>
> Mostrar las fechas exactas del periodo seleccionado.
>
> Todas las estadísticas y gráficas deben actualizarse automáticamente al cambiar el periodo.
>
> Comparar los resultados con el periodo inmediatamente anterior de la misma duración.
>
> Utilizar formato numérico español y zona horaria Europe/Madrid.
>
> ## 6. Resumen general
>
> Crear cuatro tarjetas horizontales siguiendo la referencia visual.
>
> ### Seguidores totales
> Suma de seguidores y suscriptores de las plataformas disponibles. Indicar que puede haber usuarios repetidos entre plataformas.
>
> ### Nuevos seguidores
> Crecimiento neto durante el periodo seleccionado.
>
> ### Visualizaciones de vídeo
> Total de visualizaciones de vídeo durante el periodo. Separar las escuchas de audio de Spotify.
>
> ### Publicaciones
> Número total de contenidos publicados durante el periodo.
>
> Cada tarjeta incluirá:
>
> - Nombre de la métrica.
> - Cifra principal.
> - Variación porcentual respecto al periodo anterior.
> - Flecha de tendencia.
> - Minigráfica de evolución real (sparkline).
> - Tooltip explicativo.
>
> Utilizar colores diferentes para cada minigráfica, como en la imagen adjunta.
>
> ## 7. Rendimiento por plataforma
>
> Crear una tabla central con las cinco plataformas:
>
> 1. Instagram
> 2. TikTok
> 3. YouTube
> 4. Facebook
> 5. Spotify
>
> Columnas:
>
> - Logotipo oficial y nombre de la plataforma.
> - Seguidores o suscriptores.
> - Crecimiento porcentual.
> - Reproducciones.
> - Alcance.
> - Publicaciones.
> - Flecha para consultar el detalle.
>
> Las filas tendrán un efecto hover discreto.
>
> Permitir ordenar la tabla por cada métrica.
>
> Cuando una plataforma no facilite determinada métrica, mostrar un guion largo (—) con un tooltip explicativo.
>
> Nunca sustituir información no disponible por un cero.
>
> ## 8. Detalle individual de cada plataforma
>
> Al pulsar una plataforma, abrir una vista de detalle dentro del propio dashboard, manteniendo el periodo seleccionado.
>
> Mostrar únicamente las métricas que realmente estén disponibles para cada plataforma mediante sus integraciones autorizadas.
>
> ### Instagram
>
> - Seguidores.
> - Crecimiento.
> - Visualizaciones.
> - Cuentas alcanzadas.
> - Interacciones.
> - Me gusta.
> - Comentarios.
> - Compartidos.
> - Guardados.
> - Visitas al perfil.
> - Rendimiento de Reels.
> - Rendimiento de Stories.
> - Engagement.
>
> ### TikTok
>
> - Seguidores.
> - Crecimiento.
> - Visualizaciones.
> - Visitas al perfil.
> - Me gusta.
> - Comentarios.
> - Compartidos.
> - Tiempo medio de visualización.
> - Porcentaje de finalización.
> - Engagement.
>
> ### YouTube
>
> - Suscriptores.
> - Nuevos suscriptores.
> - Visualizaciones.
> - Horas de reproducción.
> - Duración media de visualización.
> - Impresiones.
> - CTR de miniaturas.
> - Retención de audiencia.
> - Me gusta y comentarios.
>
> Separar claramente los Shorts de los episodios completos.
>
> Es especialmente importante para la representación comercial del podcast.
>
> ### Facebook
>
> - Seguidores.
> - Crecimiento.
> - Alcance.
> - Visualizaciones.
> - Interacciones.
> - Reacciones.
> - Comentarios.
> - Compartidos.
> - Rendimiento de Reels.
>
> ### Spotify
>
> - Seguidores.
> - Oyentes.
> - Reproducciones.
> - Horas de consumo.
> - Rendimiento por episodio.
> - Retención.
> - Evolución de audiencia.
>
> Investigar específicamente las posibilidades de Spotify for Creators y las estadísticas de podcast.
>
> ## 9. Gráficas
>
> Debajo de la tabla principal incluir dos gráficas en paralelo, tal como aparecen en la imagen de referencia.
>
> ### Evolución de seguidores
>
> - Gráfica de líneas con área de relleno sutil.
> - Evolución diaria.
> - Selector de plataforma o todas.
> - Tooltip con fecha y cifra exacta.
>
> ### Evolución de visualizaciones
>
> - Gráfica de barras verticales.
> - Visualizaciones diarias.
> - Selector de plataforma.
> - Tooltip con información detallada.
>
> Las gráficas deben ser interactivas, responsivas y coherentes con el diseño general.
>
> Utiliza una librería compatible con el proyecto existente, como Recharts, Chart.js o Apache ECharts.
>
> ## 10. Publicaciones destacadas
>
> Añadir debajo de las gráficas una sección de contenidos con mejor rendimiento.
>
> Cada publicación mostrará:
>
> - Miniatura original.
> - Plataforma.
> - Título o descripción abreviada.
> - Fecha de publicación.
> - Tipo de contenido.
> - Visualizaciones.
> - Me gusta.
> - Comentarios.
> - Compartidos.
> - Engagement, cuando esté disponible.
> - Enlace a la publicación original.
>
> Permitir filtrar por plataforma y ordenar por rendimiento o fecha de publicación.
>
> Mostrar inicialmente las 5 mejores publicaciones y permitir consultar el resto mediante «Ver todas».
>
> ## 11. Audiencia y demografía
>
> Incluir una sección desplegable para consultar información especialmente útil para la agencia y las marcas.
>
> - Distribución por género.
> - Distribución por franjas de edad.
> - Principales países.
> - Principales ciudades.
> - Porcentaje de audiencia española.
>
> Utilizar gráficas de barras horizontales y gráficos de anillo cuando sean apropiados.
>
> Mostrar los datos por plataforma, respetando las limitaciones y umbrales de privacidad de cada API.
>
> No inventar distribuciones demográficas agregadas.
>
> ## 12. Integraciones y automatización
>
> Investiga e implementa las conexiones oficiales disponibles:
>
> - Instagram Graph API.
> - Facebook Graph API / Page Insights.
> - TikTok for Developers y TikTok API for Business, según proceda.
> - YouTube Data API.
> - YouTube Analytics API.
> - Spotify for Creators y opciones oficiales disponibles para podcast.
>
> Antes de implementar cada integración, consulta la documentación oficial actualizada.
>
> Determina:
>
> - Métricas disponibles.
> - Permisos necesarios.
> - Tipo de cuenta requerido.
> - Necesidad de revisión de aplicación.
> - Límites de consultas.
> - Disponibilidad de histórico.
> - Coste.
> - Posibilidad de automatización.
>
> No presupongas que todas las APIs ofrecen todas las métricas solicitadas.
>
> Para las plataformas que no permitan automatización completa, prepara una alternativa de importación manual mediante CSV desde una utilidad privada de administración inaccesible para la agencia.
>
> No utilices scraping, automatizaciones de inicio de sesión ni contraseñas de nuestras redes sociales.
>
> ## 13. Almacenamiento y actualización
>
> Diseña un sistema de almacenamiento persistente que permita mantener un histórico de estadísticas cuando las condiciones de cada plataforma lo permitan.
>
> Aprovecha la infraestructura existente o una alternativa gratuita compatible con el alojamiento.
>
> - Actualización automática cada 24 horas.
> - Tareas programadas en el servidor.
> - Almacenamiento de métricas diarias.
> - Actualización de estadísticas de publicaciones anteriores.
> - Renovación automática de tokens cuando sea posible.
> - Protección de tokens y secretos en el servidor.
> - Control de errores y reintentos.
> - Evitar registros duplicados.
> - Respetar las políticas de conservación de datos de cada API.
>
> El dashboard debe consultar nuestra base de datos para evitar consumir llamadas a las APIs cada vez que la agencia acceda.
>
> Si falla una integración, conservar los últimos datos válidos permitidos e indicar cuándo se actualizaron.
>
> Mostrar el estado de actualización de cada plataforma.
>
> ## 14. Integridad de los datos
>
> Este dashboard será utilizado con fines comerciales.
>
> Es fundamental que las estadísticas sean fiables.
>
> - No inventar datos.
> - No generar históricos ficticios.
> - No confundir alcance con impresiones.
> - No sumar alcances diarios como si fueran usuarios únicos.
> - No presentar seguidores agregados como personas únicas.
> - Diferenciar reproducciones de vídeo y escuchas de audio.
> - Identificar las métricas que tengan cobertura parcial.
> - Explicar mediante tooltips cómo se calcula cada indicador.
> - No calcular variaciones cuando falte el periodo de comparación.
>
> ## 15. Desarrollo por fases
>
> FASE 1 — Auditoría
>
> Analiza el proyecto existente y la viabilidad de las cinco integraciones.
>
> Entrega una tabla de viabilidad indicando métricas, permisos, costes y limitaciones reales.
>
> FASE 2 — Interfaz
>
> Construye el dashboard completo siguiendo la imagen adjunta.
>
> Utiliza datos ficticios realistas exclusivamente en un modo de demostración claramente identificado.
>
> Quiero poder revisar y navegar por toda la interfaz antes de conectar las cuentas reales.
>
> FASE 3 — Acceso privado
>
> Implementa la autenticación mediante contraseña y protege tanto el frontend como el backend.
>
> FASE 4 — Integraciones
>
> Implementa las conexiones reales y la persistencia de datos.
>
> Guíame paso a paso para obtener las credenciales y permisos que requieran mi intervención.
>
> FASE 5 — Automatización y producción
>
> Configura las actualizaciones automáticas, realiza pruebas, verifica el funcionamiento móvil y prepara el despliegue.
>
> Desactiva completamente los datos de demostración en producción.
>
> ## 16. Entrega
>
> Al finalizar quiero disponer de:
>
> - Dashboard funcional.
> - Acceso protegido mediante contraseña.
> - Código integrado en el proyecto.
> - Archivo .env.example sin credenciales reales.
> - Documentación de instalación.
> - Instrucciones para cambiar la contraseña.
> - Instrucciones para conectar cada plataforma.
> - Documentación de las tareas automáticas.
> - Relación de métricas disponibles y pendientes.
> - Pruebas de acceso no autorizado y de funcionamiento.
>
> Comienza analizando el proyecto y desarrollando la interfaz. No te limites a proponer un plan de trabajo.
>
> Mantén la solución sencilla, profesional y fácil de mantener.
>
> Evita añadir funcionalidades ajenas al objetivo del dashboard.

L2 (evidencia y decisiones, 2026-12-15):
- `bun test src/lib/analytics/analytics.test.ts` → 24 pass / 0 fail; `bun test src/lib/analytics/auth.test.ts` → 24 pass / 0 fail.
- Dependencias añadidas: `chart.js@4.6.3`, `bcryptjs@3.0.3` (Risk: item 5 → verificación independiente T12).
- Script npm `analytics:password` en `package.json`.
- `public/robots.txt`: añadido `Disallow: /analytics`. `astro.config.mjs`: filtro del sitemap excluye `/analytics` (zona de riesgo alto del AGENTS del proyecto → doble verificación).
- Límite encontrado: la política de seguridad del harness bloquea leer o escribir el fichero de ejemplo de variables de entorno; las tres variables (`ANALYTICS_PASSWORD_HASH`, `ANALYTICS_SESSION_SECRET`, `ANALYTICS_DEMO_MODE`) quedan documentadas en `docs/analytics.md` y pendientes de que el usuario las añada a ese fichero.
- Patrón de sesión: el token HMAC incluye la huella del hash de contraseña; cambiar `ANALYTICS_PASSWORD_HASH` invalida todas las sesiones.
- Nota técnica: `astro check` en este repo informa «0 files» y no comprueba los `.ts`; el build no es prueba de tipos para los `.ts`.

L3 (cierre de fases 1-3, 2026-12-15):
- Verificación independiente T12: S2 (auth, middleware, login/logout, páginas, isDemoMode, seguridad de la web pública, higiene del repo) → MET en los 7 puntos; Risk item 5 (dependencias `chart.js@4.6.3`, `bcryptjs@3.0.3` + transitiva `@kurkle/color@0.6.6`, solo en el bundle privado) → MET. Corregido el único error de tipos detectado (`src/lib/analytics/demo.ts:467`).
- Checks finales: `bun test` → 71 pass / 0 fail (222 expects, 4 ficheros); `bun run build` → OK (astro check + build + bundle Vercel).
- Smoke HTTP (dev, demo): `/analytics` sin sesión → 200 con «Acceso privado» y sin HTML del dashboard; login correcto → 200 + cookie `knc_analytics_session` HttpOnly/SameSite=Strict/Max-Age=604800; dashboard → 200 con las secciones; `/api/analytics/*` sin sesión → 401 `{"error":"No autorizado."}`; cabeceras `Cache-Control: no-store, no-cache, must-revalidate, private` y `X-Robots-Tag: noindex, nofollow`; home pública 200 sin enlaces a /analytics; con `VERCEL_ENV=production` no aparece «Datos de ejemplo».
- Ajuste de peso: el HTML de `/analytics` pasó de ~488 KB a ~192 KB moviendo los 5 logos de plataforma a un sprite único (`PlatformSprite.astro`).
- Límites declarados: la revisión visual con navegador automatizado no se pudo hacer (MCP de navegador con ECONNRESET en este entorno) y el fichero de ejemplo de variables de entorno sigue bloqueado por la política del harness. Ambas cosas quedan pendientes para el usuario.
- Investigación de `C:\Users\rober\KNC ytb-auto` (petición del usuario): Composio se usa solo para publicar en IG y Facebook (5 acciones: post/publish/get media de IG, publish/list reels de FB) y leer el estado de lo publicado; no hay ninguna acción de insights, demografía ni seguidores. El «servidor 24/7» es una caja Debian por Tailscale que solo sirve ficheros de vídeo; el pipeline real corre en la máquina Windows o con `docker compose`. Almacén SQLite (`knc.db`) con tabla `metric_observation` y sin salida HTTP hacia kncelados.com. TikTok no conectado y Spotify ausente.
- Decisión del usuario (2026-12-15): Fase 4 por **APIs oficiales + Supabase + cron en Vercel** (opción 1). Composio no se utiliza para analíticas. Fases 4-5 quedan pendientes de credenciales y del alta de Supabase.

L4 (corrección, 2026-12-15): «contraseña incorrecta» en local con el `.env` correcto.
- Causa: Vite expande los signos `$` de los ficheros de entorno. El hash `$2b$12$…` llega a `import.meta.env` mutilado (46 caracteres, sin `$2b$12$`), bcrypt falla y el login respondía 401 «Contraseña incorrecta». Comprobado con `vite.loadEnv` sobre el `.env` real (longitud 46, 2 signos `$`) frente a `dotenv.parse` (60 caracteres, válido).
- Corrección: `normalizePasswordHash()` en `src/lib/analytics/auth.ts` acepta bcrypt en claro, con `$` escapados (`\$`), en base64url o entre comillas; un valor sin hash bcrypt válido hace que la configuración sea inválida (503 «no configurado», nunca 401). El script imprime el hash en base64url (sin `$`) y el bcrypt de referencia como comentario. Tests nuevos en `src/lib/analytics/auth-hash.test.ts` (79 tests en total).
- Acción del usuario: reejecutar `bun run analytics:password` con la misma contraseña, sustituir la línea `ANALYTICS_PASSWORD_HASH` del `.env` por la nueva (base64url) y reiniciar `bun run dev`.

## Tasks (Fase 4 — añadidas el 2026-12-15 tras la decisión del usuario)

| ID | Tarea | Specs | Ruta | Commit | Estado |
|---|---|---|---|---|---|
| T13 | Base de datos y lectura: esquema Supabase (métricas diarias, publicaciones, demografía, alcance por periodo, estado), cliente de almacenamiento y `loadDataset` leyendo de Supabase en producción | S13, S14 | writer F4a | 398f720 | hecho |
| T14 | Colectores diarios: cliente Meta (Instagram + Facebook Graph), cliente YouTube (Data + Analytics), renovación de tokens, reintentos, aislado de errores por plataforma | S12, S13 | writer F4b | bb95ff7, 452e366 | hecho (Meta verificado contra API real; YouTube pendiente de credenciales) |
| T15 | Endpoint de cron `POST /api/cron/analytics` protegido con `CRON_SECRET`: colecta diaria, upsert idempotente, refresco de los últimos 3 días, actualización de estado por plataforma | S13 | writer F4b | bb95ff7 | hecho (la programación horaria en Vercel va con T17) |
| T16 | Importación manual CSV (Spotify y lo que no dé API): utilidad privada de administración inaccesible para la agencia | S12, S13 | pendiente | pendiente | pendiente |
| T17 | TikTok (Business Accounts API) y programación del cron en Vercel, pruebas de producción y desactivación de la demo | S12, S13, S15 | pendiente | pendiente | pendiente |

L5 (2026-12-15): el usuario arranca la Fase 4 («conectamos las redes»). Orden acordado: Supabase y Meta (Instagram + Facebook) primero; YouTube después; TikTok y Spotify al final (TikTok requiere revisión de TikTok; Spotify solo CSV).

L6 (2026-12-15, cierre de T14-T15): colectores + cron construidos y commiteados (`bb95ff7`). `bun test` 129 pass / 0 fail; build OK. Supuestos documentados en `docs/analytics-env-fase4.md`: Graph API v23.0, seguidores IG como snapshot+serie, alcance de periodo Meta = null honesto (la API solo da únicos diarios; nunca suma), YouTube con suscriptores derivados hacia atrás e impresiones aplazadas (informes masivos). Pendiente del usuario: credenciales (Supabase tras su mantenimiento de 14:15-15:15 UTC; app de Meta). Luego: aplicar esquema, config, primera colecta manual y cron en Vercel (T17).

L7 (2026-12-15, integración real de Meta): MCP de Supabase autenticado y esquema aplicado (6 tablas + RLS activado con OK del usuario). Cuenta de Facebook `Rup Soyyo` autorizada vía KNCONSOLE (App ID 1771250230557356) con todos los permisos; `me/accounts` vacío para ese token → página y token obtenidos por ID directo: página Kncelados `436276402908140` (124.979 seguidores), IG `@kncelados` `17841462671116377` (463.646 seguidores). API real verificada: IG v23 solo da series diarias de reach/viewers/active_follower_count; views, interacciones, likes… son total_value por ventana (≤30 días por llamada); FB da page_follows/page_media_view/page_post_engagements diarios y alcance único solo diario. Colector adaptado (`452e366`): backfill de 90 días en la primera colecta, totales por ventana con guarda de insensibilidad, demografía por dimensión, y el dashboard usa `extras.views` cuando no hay serie diaria.
- Primera colecta real: IG 90 días escritos, FB 89 días, estado ok (22 s). Datos en Supabase: metric_daily 179 filas (2026-09-17 → 2026-12-15), period_extras/reach 3 ventanas actuales + 3 anteriores (IG), posts 41 IG + 43 FB, demografía IG 101 filas.
- Vista real 30 días: Seguidores totales 588.660; Nuevos 2.063; Visualizaciones 4.635.988 (IG 3.992.145 + FB 643.843); Publicaciones 25; IG alcance 1.711.586; FB alcance «—» (la API solo da únicos diarios); YouTube/TikTok/Spotify `not-connected`.
- Temps con tokens eliminados de /tmp. Pendiente: YouTube (OAuth Google), TikTok (Business API), Spotify (CSV), cron en Vercel + variables en producción (T16-T17), y rotar el App Secret de Meta (quedó visible en el chat).

L8 (2026-12-15, YouTube y colecta completa): YouTube conectado con OAuth de Google (Data + Analytics API; canal `UCE-eoLCXj4QYxuA2zaBquew`, 153.000 subs). Colector adaptado a la API real (`150c5fb`): split Shorts/VideoOnDemand por dimensión `creatorContentType`, retraso de datos de 2-3 días con re-colecta de 6 días, demografía edad/género (país no soportado → nota), posts paginados en lotes de 50 (Short ≤ 180 s), impresiones/CTR pendientes de la Reporting API. El token de página de Meta derivado del token corto caducó; regenerado con el token de 60 días → permanente.
- Colecta completa OK: instagram ok (3 días re-colectados), facebook ok (2), youtube ok (6); 22 s.
- Vista real 30 días (16 nov – 15 dic 2026): Seguidores totales 741.660 (+0,4 %); Nuevos 2.722; Visualizaciones de vídeo 5.792.125 (+3,2 %); Publicaciones 108; IG 463.646 / 3.999.713 reprod. / alcance 1.717.519 / 13 posts; YouTube 153.000 / 1.148.568 (Shorts 1.049.818, episodios 98.750; 24.085 h; retención 48 %) / 81 posts; Facebook 125.014 / 643.844 / 14 posts; TikTok y Spotify `not-connected`; 108 publicaciones en el periodo.
- Pendiente: TikTok (Business API), importación CSV de Spotify (T16), cron en Vercel + variables en producción (T17), rotar secretos que quedaron visibles en el chat (Meta App Secret; opcional secreto OAuth de Google).
