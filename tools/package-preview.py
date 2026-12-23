"""Package the dependency-free Firefox preview with manifest at the ZIP root."""
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile
import argparse
import json

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('output', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
preview = root / 'preview'
output = args.output.resolve()
if output.is_relative_to(preview):
    parser.error('Output must be outside preview/')

manifest = json.loads((preview / 'manifest.json').read_text(encoding='utf-8'))
required = {
    'manifest.json',
    'dashboard.html',
    'dashboard.js',
    'trace.js',
    'core.js',
    'page.js',
    'style.css',
    *manifest['background']['scripts'],
}
files = {
    file.relative_to(preview).as_posix(): file
    for file in sorted(preview.rglob('*'))
    if file.is_file() and not any(p.startswith('.') for p in file.relative_to(preview).parts)
}
missing = required - files.keys()
if missing:
    parser.error('Missing preview files: ' + ', '.join(sorted(missing)))

# Validate a temporary archive before replacing an existing install bundle.
with NamedTemporaryFile(dir=output.parent, prefix='.preview-', suffix='.zip', delete=False) as tmp:
    temporary = Path(tmp.name)
try:
    with ZipFile(temporary, 'w', ZIP_DEFLATED) as archive:
        for name, file in files.items():
            archive.write(file, name)
    with ZipFile(temporary) as archive:
        if archive.testzip() is not None:
            raise RuntimeError('Corrupt preview ZIP')
        if json.loads(archive.read('manifest.json')) != manifest:
            raise RuntimeError('Packaged manifest differs from source')
        if set(archive.namelist()) != files.keys():
            raise RuntimeError('Unexpected archive contents')
        for name, file in files.items():
            if archive.read(name) != file.read_bytes():
                raise RuntimeError(f'Packaged file differs from source: {name}')
    temporary.replace(output)
finally:
    temporary.unlink(missing_ok=True)
print(output)
