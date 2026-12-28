#!/bin/bash
set -e
cd "$(dirname "$0")"/..
f=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
s=/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf
make_clip() {
 name=$1; title=$2; first=$3; second=$4
 ffmpeg -hide_banner -loglevel error -y -f lavfi -i color=c=0x111216:s=640x360:r=24:d=10 -vf "drawbox=x=48:y=34:w=544:h=292:color=0x2C2A27:t=1,drawbox=x=75:y=104:w=54:h=2:color=0xD9B978:t=fill,drawtext=fontfile=$f:text='ACADEMIA  /  MUESTRA, SIN VALIDEZ':x=75:y=59:fontsize=14:fontcolor=0xD9B978,drawtext=fontfile=$s:text='$title':x=75:y=131:fontsize=32:fontcolor=0xF6EFDF,drawtext=fontfile=$f:text='$first':x=75:y=210:fontsize=19:fontcolor=0xE8DECB:enable='lt(t,5)',drawtext=fontfile=$f:text='$second':x=75:y=210:fontsize=19:fontcolor=0xE8DECB:enable='gte(t,5)',drawtext=fontfile=$f:text='VIDEO DE PRUEBA · SIN AUDIO':x=75:y=285:fontsize=13:fontcolor=0xB4AB99" -c:v libx264 -profile:v baseline -pix_fmt yuv420p -movflags +faststart -an "demo-media/$name.mp4"
}
make_clip consulta-objetivos 'Acordar expectativas' 'Pregunta qué resultado busca.' 'Anota las dudas para conversarlas.'
make_clip privacidad-fotos 'Fotos y permiso de uso' 'Pregunta si permite tomar la foto.' 'Publicarla requiere un permiso distinto.'
