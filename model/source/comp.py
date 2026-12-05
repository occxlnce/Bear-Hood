import sys
from PIL import Image
names=sys.argv[1].split(','); out=sys.argv[2]
ims=[]
for n in names:
    im=Image.open(f'/tmp/w/renders/{n}.png').convert('RGBA')
    bg=Image.new('RGBA',im.size,(255,255,255,255)); bg.alpha_composite(im); ims.append(bg.convert('RGB'))
W=sum(i.width for i in ims); H=max(i.height for i in ims)
c=Image.new('RGB',(W,H),'white'); x=0
for i in ims: c.paste(i,(x,0)); x+=i.width
c.save(out)
