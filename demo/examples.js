const dt = new DataTransfer()
for(const [name,items] of [['Voyage',['Train','Hôtel']],['Repas',['Déjeuner','Souper']]]){
 const d=await PDFLib.PDFDocument.create()
 for(const item of items){
  const p=d.addPage([420,540]), color=PDFLib.rgb(.10,.19,.30)
  const accent=dt.files.length ? PDFLib.rgb(.73,.21,.30) : PDFLib.rgb(.02,.42,.72)
  p.drawRectangle({x:0,y:525,width:420,height:15,color:accent})
  p.drawRectangle({x:26,y:192,width:368,height:74,color:PDFLib.rgb(.92,.95,.98)})
  const line=(text,y,size=16)=>p.drawText(text,{x:36,y,size,color})
  line('ER_AP    /    EXEMPLE FICTIF',480,13)
  line(item,408,36)
  line('Montréal    /    12 juin',368)
  p.drawLine({start:{x:36,y:330},end:{x:380,y:330},color})
  line(['Billet aller simple','Nuitée','Menu du midi','Table d’hôte'][dt.files.length*2+items.indexOf(item)],290)
  p.drawText('TOTAL',{x:315,y:220,size:13,color:accent})
  for(let i=0;i<60;i++)p.drawRectangle({x:36+i*3,y:92,width:1+(i*7%3)*.7,height:37,color})
  line(['84,50','175,00','18,20','46,90'][dt.files.length*2+items.indexOf(item)]+' $',215,32)
  line('Document de démonstration',48,12)
 }
 dt.items.add(new File([await d.save()],name+'.pdf',{type:'application/pdf'}))
}
const input=document.querySelector('#files')
input.files=dt.files
input.dispatchEvent(new Event('change'))
