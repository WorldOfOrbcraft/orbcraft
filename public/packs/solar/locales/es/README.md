# Atlas del sistema solar v1.0.0

[English](../../README.md) · [简体中文](../zh-Hans/README.md) · Español · [日本語](../ja/README.md)

Incluye los ocho planetas y la Luna. En Studio, abre cada archivo *.orbcraft.json desde Guardar y cargar → Abrir proyecto. Son archivos WorldProject de Orbcraft 0.6.0, basados en el commit ce6159a2d1bdbbccd7fc091c9200c180c9eafe15. El [catálogo](catalog.json) registra fuentes e incertidumbres. Las cuatro configuraciones *.gas.json se leen con parseGasSettings de @dajiaohuang/orbcraft/procedural para crear planetas con createGasPlanet. Studio no las aplica al importar un proyecto.

La [tabla de parámetros planetarios del JPL](https://ssd.jpl.nasa.gov/planets/phys_par.html) emplea radios medios equivalentes en volumen. Los ocho registros planetarios remiten a la referencia D (Archinal et al. 2018, informe IAU/IAG 2015). El radio medio y la sigma de la Luna proceden de la [tabla de satélites del JPL](https://ssd.jpl.nasa.gov/sats/phys_par/), referencia 1. Las tablas no especifican una época aplicable. La fecha de consulta, 2026-11-26, identifica la versión de los datos. Las incertidumbres publicadas como ± se convierten a metros sin suponer un nivel de confianza. Solo se reproducen datos numéricos. Los artículos e imágenes pueden tener sus propios derechos y no se atribuye una licencia CC0 al sitio del JPL. Las [directrices de la NASA](https://www.nasa.gov/nasa-brand-center/images-and-media/) cubren sus medios e insignias. Los derechos de terceros deben verificarse por separado. El paquete no incluye medios ni insignias de la NASA.

planet.radiusM se mide en metros. El catálogo y las notas registran las incertidumbres. Las coordenadas están fijas al cuerpo y se expresan en grados positivos hacia el este y el norte, con límites globales [-180, -90, 180, 90]. No hay elementos geográficos. La cámara inicial a 0°/0° solo sirve para la visualización. La cuadrícula 2×2 de valores nulos indica ausencia de datos de elevación. Las esferas de radio medio omiten el achatamiento y no implican que los gigantes tengan una superficie sólida. El paquete carece de superficies reales, texturas, órbitas, estrellas, otros satélites y épocas aplicables a la posición u orientación. Los ajustes y semillas de los gigantes son ilustraciones originales sin calibración observacional ni histórica. No se han ajustado los colores, anillos ni fenómenos meteorológicos. Urano y Neptuno solo difieren en la semilla. Los ajustes tampoco proceden de una reconstrucción por inversión de datos.

Los nueve proyectos originales se abrieron con el selector de archivos de Studio y las cuatro configuraciones gaseosas originales se comprobaron con el analizador procedural de la misma revisión.

Los archivos en inglés están en la raíz del paquete. Las demás lenguas usan los mismos nombres de archivo en `locales/<BCP47>/`. Las rutas de proyecto se resuelven desde el archivo de catálogo. El campo name contiene el nombre visible y nameZh conserva el nombre en chino simplificado.

Fuentes de los nombres: [planetas, NASA StarChild](https://starchild.gsfc.nasa.gov/docs/StarChild_Spanish/docs/StarChild/solar_system_level1/planets.html) y [Luna, NASA Science](https://assets.science.nasa.gov/content/dam/science/psd/earths-moon/outreach-materials/IOMN-2026-spanish.pdf).

[Parámetros físicos](../../physical-parameters/README.md)

[Inventario de fuentes de Solar](../../inventory/index.es.html)
