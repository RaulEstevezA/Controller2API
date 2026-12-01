# Controller2API · Escritorio

Versión de escritorio de Controller2API: Python + PySide6.

Hace lo mismo que la versión web, en tu equipo y sin navegador, y pasa los mismos casos de prueba de [`shared/test-cases/`](../shared/README.md).

Qué hace la herramienta y su filosofía están en el [README principal](../README_es.md).

## Descarga

| Sistema | Archivo |
|---|---|
| macOS (Apple Silicon) | [Controller2API-macOS.dmg](https://github.com/RaulEstevezA/Controller2API/releases/latest/download/Controller2API-macOS.dmg) |
| Windows (x64) | [Controller2API-Windows.zip](https://github.com/RaulEstevezA/Controller2API/releases/latest/download/Controller2API-Windows.zip) |
| Windows (ARM64) | [Controller2API-Windows-ARM64.zip](https://github.com/RaulEstevezA/Controller2API/releases/latest/download/Controller2API-Windows-ARM64.zip) |
| Linux (x64) | [Controller2API-Linux.tar.gz](https://github.com/RaulEstevezA/Controller2API/releases/latest/download/Controller2API-Linux.tar.gz) |
| Linux (ARM64, Ubuntu 24.04 o más nueva) | [Controller2API-Linux-ARM64.tar.gz](https://github.com/RaulEstevezA/Controller2API/releases/latest/download/Controller2API-Linux-ARM64.tar.gz) |

Todas las versiones están en [Releases](https://github.com/RaulEstevezA/Controller2API/releases). Los enlaces funcionan en cuanto se publique la primera versión.

> [!NOTE]
> La aplicación empaquetada se ha compilado y comprobado en **macOS** (Apple Silicon). Las versiones de Windows y Linux las compila GitHub Actions y pasan los tests y una prueba de arranque automática, pero nadie las ha usado todavía en un equipo real. Si encuentras algún problema, escríbeme a [contact.raulesteveza@gmail.com](mailto:contact.raulesteveza@gmail.com).

- **macOS:** abre el `.dmg` y arrastra Controller2API a Aplicaciones.
- **Windows:** descomprime el `.zip` y ejecuta `Controller2API.exe` dentro de la carpeta `Controller2API`.
- **Linux:** descomprime con `tar -xzf Controller2API-Linux.tar.gz` (o `Controller2API-Linux-ARM64.tar.gz`) y ejecuta `Controller2API/Controller2API`. En algunas distribuciones hace falta instalar `libxcb-cursor0`. La versión ARM64 necesita una distribución de 2024 o más nueva (glibc 2.39, como Ubuntu 24.04).

### Abrirla la primera vez

La aplicación no está firmada (firmarla requiere cuentas de pago de Apple y Microsoft), así que el sistema avisa la primera vez que se abre:

- **macOS** dice que no ha podido verificar que la app esté libre de software malicioso. Pulsa **Hecho**, ve a **Ajustes del Sistema → Privacidad y seguridad**, baja hasta **Seguridad** y pulsa **Abrir igualmente**. Solo hay que hacerlo una vez.
- **Windows** muestra "Windows protegió su PC". Pulsa **Más información** y después **Ejecutar de todas formas**.

El código es el de este repositorio y los archivos los compila GitHub Actions ([workflow](../.github/workflows/release-desktop.yml)).

## Diferencias con la versión web

- Funciona sin conexión: no tiene enlaces a las demás herramientas.
- Los paneles Controladores y Endpoints están uno al lado del otro y el panel Proyecto debajo; los separadores se pueden arrastrar.
- Los archivos generados se guardan con el diálogo del sistema (un archivo o el .zip entero), que se abre en la carpeta Descargas.

## Ejecutar en local

Requisitos: Python 3.12 o posterior.

```bash
cd desktop
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
python -m pytest                   # pruebas
ruff check .                       # análisis estático
python -m controller2api           # abrir la aplicación
```

## Generar el ejecutable

```bash
pip install -e ".[build]"
pyinstaller packaging/controller2api.spec
dist/Controller2API.app/Contents/MacOS/Controller2API --smoke-test   # macOS; dist/Controller2API/Controller2API en los demás
```

El resultado queda en `dist/`: `Controller2API.app` en macOS y una carpeta `Controller2API` con el ejecutable en Windows y Linux. PyInstaller no compila para otros sistemas: cada uno se genera en su propio sistema operativo. `--smoke-test` abre la ventana y la muestra en los dos idiomas, para comprobar que no falta nada en el paquete.

## Estructura

```
controller2api/
  core/          El espejo de web/src/core/: lectura de los controladores, diseño de endpoints, la capa HTTP de
                 cada framework (generate/), el contrato OpenAPI y el .zip; sin Qt
  ui/            La ventana (PySide6): presentación, los tres paneles, textos y tema
  assets/        El icono, el mismo SVG que web/public/favicon.svg
packaging/       Spec de PyInstaller, lanzador, prueba de arranque e iconos
tests/           Los casos compartidos de shared/test-cases/ y la ventana
```

## Desarrollador

**Raul Estevez**

- [Web personal](https://raulesteveza.github.io/)
- [Perfil de LinkedIn](https://www.linkedin.com/in/raulesteveza/)

## Licencia

[MIT](../LICENSE)
