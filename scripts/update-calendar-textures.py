from pathlib import Path
from PIL import Image, ImageOps
import io, json, struct
import argparse

parser=argparse.ArgumentParser()
parser.add_argument("source",type=Path)
args=parser.parse_args()
root=Path("public/calendario")
model=root/"calendario-2027-web-v04.glb"
raw=model.read_bytes()
n,kind=struct.unpack_from("<II",raw,12)
assert kind==0x4e4f534a
doc=json.loads(raw[20:20+n])
size,kind=struct.unpack_from("<II",raw,20+n)
assert kind==0x004e4942
binary=raw[28+n:28+n+size]
replacements={}
for i,month in enumerate(("enero","febrero","marzo"),1):
    for suffix,label in (("lamina","LAMINA SUPERIOR"),("calendario","CALENDARIO INFERIOR")):
        name=f"{month}-{suffix}"
        source=args.source/f"{i:02} {month.upper()} - {label}.png"
        with Image.open(source) as original:
            im=ImageOps.exif_transpose(original).convert("RGB")
            assert abs(im.width/im.height-3508/2480)<.01
            def jpeg(width,quality):
                scaled=im.resize((width,round(im.height*width/im.width)),Image.Resampling.LANCZOS)
                out=io.BytesIO()
                scaled.save(out,"JPEG",quality=quality,subsampling=0,optimize=True)
                return out.getvalue()
            replacements[name]=jpeg(1920,83 if suffix=="calendario" else 79)
            (root/"preview"/f"{name}.jpg").write_bytes(jpeg(1024,79 if suffix=="calendario" else 75))
            print(name,source.stat().st_size,len(replacements[name]))
for name in ("portada-2027","enero-lamina","febrero-lamina","marzo-lamina"):
    with Image.open(root/"preview"/f"{name}.jpg") as im:
        im.thumbnail((240,240),Image.Resampling.LANCZOS)
        im.save(root/"preview"/f"{name}-thumb.webp","WEBP",quality=78,method=6)
by_view={x["bufferView"]:replacements[x["name"]] for x in doc["images"] if x["name"] in replacements}
assert len(by_view)==6
new=bytearray()
for i,view in enumerate(doc["bufferViews"]):
    offset=view.get("byteOffset",0)
    payload=by_view.get(i,binary[offset:offset+view["byteLength"]])
    new.extend(b"\0"*((-len(new))%4))
    view["byteOffset"]=len(new)
    view["byteLength"]=len(payload)
    new.extend(payload)
doc["buffers"][0]["byteLength"]=len(new)
new.extend(b"\0"*((-len(new))%4))
js=json.dumps(doc,separators=(",",":")).encode()
js+=b" "*((-len(js))%4)
out=struct.pack("<4sII",b"glTF",2,28+len(js)+len(new))+struct.pack("<II",len(js),0x4e4f534a)+js+struct.pack("<II",len(new),0x004e4942)+new
model.write_bytes(out)
print("GLB",len(raw),"->",len(out))
