"""Assemble an offline preview from a verified QEMU NSIS extraction and Linux image."""
import hashlib, pathlib, zipfile, sys
root, firmware, disk = map(pathlib.Path, sys.argv[1:])
assert disk.is_file()
with zipfile.ZipFile('payload.zip','x',zipfile.ZIP_DEFLATED,compresslevel=4) as z:
    for file in sorted(root.iterdir()):
        if file.suffix == '.dll' or file.name in ('qemu-system-x86_64.exe','COPYING','COPYING.LIB','README.rst','VERSION'):
            z.write(file,file.name)
    for directory in ('share','lib'):
        for file in sorted((root/directory).rglob('*')):
            if file.is_file() and file.suffix != '.fd':
                z.write(file,file.relative_to(root).as_posix())
    for path in ['OVMF_CODE.4m.fd','OVMF_VARS.4m.fd','License.txt','OvmfPkg.License.txt']:
        z.write(firmware/path,path)
    z.write('LICENSE-Try-Omarchy')
    z.write(disk,'Crux.img',zipfile.ZIP_STORED)
with open('payload.zip','rb') as f:
    pathlib.Path('payload.sha256').write_text(hashlib.file_digest(f,'sha256').hexdigest())
