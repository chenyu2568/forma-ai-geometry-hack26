"""Bundle the maintained Forma app and Windows runtimes into one GUI EXE."""

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent


def add_files(archive, folder, destination):
    for file in sorted(folder.rglob('*')):
        if file.is_file() and not file.is_symlink() and '__pycache__' not in file.parts and file.suffix != '.pyc':
            archive.write(file, f'{destination}/{file.relative_to(folder).as_posix()}')


def bundle(archive, args):
    for name in ('server.js', 'package.json', 'LICENSE', 'UPSTREAM-README.md'):
        archive.write(APP / name, f'app/{name}')
    archive.write(APP / 'README_FORMA.md', 'app/README.md')
    for name in ('lib', 'public', 'runtime', 'demo', 'skills', 'vendor'):
        add_files(archive, APP / name, f'app/{name}')
    archive.write(APP / 'workspace' / 'AGENTS.md', 'app/workspace/AGENTS.md')

    archive.write(args.deps / 'node-LICENSE.txt', 'runtime/node/LICENSE.txt')
    archive.write(args.node, 'runtime/node/node.exe')
    archive.write(args.deps / 'codex-LICENSE.txt', 'runtime/codex/LICENSE.txt')
    add_files(archive, args.codex, 'runtime/codex')

    with ZipFile(args.deps / 'python-embed.zip') as python:
        for item in python.infolist():
            if item.is_dir():
                continue
            contents = python.read(item)
            if item.filename.endswith('._pth'):
                contents = contents.replace(b'#import site', b'Lib/site-packages\nimport site')
            archive.writestr(f'runtime/python/{item.filename}', contents)
    add_files(archive, args.deps / 'site-packages', 'runtime/python/Lib/site-packages')
    archive.writestr('runtime/python/geometry.cmd', '@echo off\r\n"%~dp0python.exe" "%~dp0..\\..\\app\\runtime\\geometry.py" %*\r\n')

    viewer = args.deps / 'viewer' / 'node_modules' / '@google' / 'model-viewer'
    if viewer.is_dir():
        archive.write(viewer / 'dist' / 'model-viewer.min.js', 'app/public/model-viewer.min.js')
        archive.write(viewer / 'LICENSE', 'runtime/model-viewer-LICENSE.txt')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--deps', type=Path, required=True)
    parser.add_argument('--node', type=Path, required=True)
    parser.add_argument('--codex', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    output = args.output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.deps) as temporary:
        stage = Path(temporary)
        with ZipFile(stage / 'payload.zip', 'w', ZIP_DEFLATED, compresslevel=4) as archive:
            bundle(archive, args)
        print(f'Payload: {(stage / "payload.zip").stat().st_size / 1024**2:.1f} MiB', flush=True)
        shutil.copyfile(HERE / 'main.go', stage / 'main.go')
        env = {**os.environ, 'GOOS': 'windows', 'GOARCH': 'amd64', 'CGO_ENABLED': '0',
               'GOCACHE': str((args.deps / 'go-cache').resolve())}
        result = stage / 'Forma.exe'
        subprocess.run(['go', 'build', '-trimpath', '-ldflags=-s -w -H=windowsgui', '-o', str(result), 'main.go'],
                       cwd=stage, env=env, check=True)
        shutil.copyfile(result, output)
    print(output)


if __name__ == '__main__':
    main()
