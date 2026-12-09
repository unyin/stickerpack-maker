import glob, os
from PIL import Image, ImageDraw
T=256
def checker(s):
    c=Image.new("RGB",(s,s),(255,255,255)); d=ImageDraw.Draw(c)
    for y in range(0,s,16):
        for x in range(0,s,16):
            if (x//16+y//16)%2: d.rectangle([x,y,x+15,y+15],fill=(200,200,200))
    return c
def cut(im, mpath):
    bg=checker(T); 
    if not os.path.exists(mpath):
        d=ImageDraw.Draw(bg); d.text((70,120),"no subject found",fill=(200,0,0)); return bg
    m=Image.open(mpath).convert("L").resize(im.size)
    rgba=im.copy(); rgba.putalpha(m); bg.paste(rgba.resize((T,T)),(0,0),rgba.resize((T,T))); return bg
files=sorted(glob.glob("in/*.png"))
sheet=Image.new("RGB",(T*3+40,(T+10)*len(files)+30),(255,255,255)); d=ImageDraw.Draw(sheet)
for i,h in enumerate(["original","ISNet (current app)","Apple Vision subject lift"]): d.text((10+i*(T+10),8),h,fill=(0,0,0))
for r,f in enumerate(files):
    n=os.path.basename(f); im=Image.open(f).convert("RGB"); y=30+r*(T+10)
    sheet.paste(im.resize((T,T)),(10,y)); sheet.paste(cut(im,"out/isnet_"+n),(20+T,y)); sheet.paste(cut(im,"out/vision_"+n),(30+2*T,y))
sheet.save("sheet.png"); print(sheet.size)
