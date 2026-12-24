# Ikon: gerbang dengan dua panah pesan
from PIL import Image, ImageDraw
S=768
def glyph(d,c,ox=0,oy=0,k=1.0):
    f=lambda *p:[(ox+x*k,oy+y*k) for x,y in p]; w=int(58*k)
    for y,s in((300,1),(468,-1)):
        a,b=(200,568) if s>0 else (568,200)
        d.line(f((a,y),(b,y)),fill=c,width=w)
        d.line(f((b-110*s,y-110),(b,y)) if s>0 else f((b-110*s,y+110),(b,y)),fill=c,width=w,joint='curve')
        for x,yy in f((a,y),(b,y),(b-110*s,y-110*s)): d.ellipse([x-w/2,yy-w/2,x+w/2,yy+w/2],fill=c)
i=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(i); d.rounded_rectangle([32,32,S-32,S-32],170,fill=(36,71,197,255)); glyph(d,(255,255,255,255)); i.resize((192,192),Image.LANCZOS).save('res/mipmap-xxxhdpi/icon.png')
i=Image.new('RGBA',(S,S),(255,255,255,0)); glyph(ImageDraw.Draw(i),(255,255,255,255),-154,-154,1.4); i.resize((72,72),Image.LANCZOS).save('res/drawable-xxhdpi/notif.png')
