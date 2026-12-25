// Independent PDF/A validation for invented multi-page fixtures; never use real manuscripts here.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {converters,toPdfA} from '../server/pdfa.mjs';
import {runProgram} from '../server/pmc-check.mjs';
const tools=await converters({run:runProgram});
test('25 actual three-page PDFs are converted, independently validated and retain their numbers',{skip: !process.env.REQUIRE_VERAPDF},async()=>{
 assert.ok(tools.ghostscript && tools.verapdf,'independent veraPDF and Ghostscript must be installed');
 const dir=await mkdtemp(path.join(tmpdir(),'pj-verapdf-stress-'));
 try{
  for(let i=1;i<=25;i++){
   const ps=path.join(dir,'input.ps'),pdf=path.join(dir,'input.pdf'),result=path.join(dir,'archival.pdf');
   const values=Array.from({length:3},(_,p)=>`Synthetic fixture ${i} page ${p+1} effect -${(0.5+i/100+p/1000).toFixed(3)}`);
   await writeFile(ps,'%!PS\n/Helvetica findfont 24 scalefont setfont\n'+values.map(v=>`72 700 moveto (${v}) show showpage`).join('\n'));
   const made=await runProgram('gs',['-q','-dBATCH','-dNOPAUSE','-sDEVICE=pdfwrite',`-sOutputFile=${pdf}`,ps]);assert.equal(made.code,0);
   const converted=await toPdfA(await readFile(pdf),'fixture.pdf');assert.equal(converted.validated?.valid,true,`fixture ${i}`);
   await writeFile(result,converted.bytes);const words=await runProgram('gs',['-q','-dBATCH','-dNOPAUSE','-sDEVICE=txtwrite','-sOutputFile=-',result]);assert.equal(words.code,0);
   const actual=words.stdout.replace(/\s+/g,' ');for(const value of values)assert.ok(actual.includes(value),value);
  }
 }finally{await rm(dir,{recursive:true,force:true});}
});
