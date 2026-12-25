// In-memory synthetic stress test. No real papers, network, submissions, or credentials.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {jatsArticle} from '../app/xml/jats.js';
import {articleBody} from '../app/fulltext/html.js';
import {parityProblems} from '../app/xml/parity.js';
import {pmcCheck, readXml} from '../app/xml/check.js';
const journal = {slug:'test', name:'Synthetic QA Journal', issn:'1234-5679', language:'en', copyright_holder:'The Authors', about:{publisher:'Synthetic Publisher'}};
const article = (i) => ({submission_id:`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`,title:`Synthetic fixture ${i}`,abstract:'Background: Invented.\nResults: No clinical evidence.',authors:['Ada Example'],author_details:[{name:'Ada Example',given_names:'Ada',family_name:'Example',affiliation:'Synthetic Institution'}],section:'Systematic Review and Meta-analysis',keywords:['synthetic','test'],volume:'1',issue:'1',elocation_id:`e${i}`,licence:'CC BY 4.0',copyright_holder:'The Authors',received_on:'2026-01-01',accepted_on:'2026-02-01',published_at:'2026-03-01',competing_interests:'None.',funding:'None.'});
const refs=Array.from({length:7},(_,i)=>({id:`r${i+1}`,text:`Example ${i+1}. Invented documentation. 2026.`,doi:null,pmid:null}));
const cell=(text)=>({content:[{text}],colspan:1,rowspan:1});
const languages=['Known synthetic results','Résultats synthétiques','نتائج اختبار اصطناعية','人工测试结果','Resultados sintéticos','सिंथेटिक परिणाम'];
function full(i){const n=(i%97+1)/100;const sign=i%2?'-':'+';return {version:1,acknowledgements:null,references:refs,sections:[{id:'s1',title:languages[i%languages.length],level:1,blocks:[{type:'paragraph',content:[{text:`Effect ${sign}${n.toFixed(2)}; limits -1.25 to 0.83; P < 0.05; intervention was not superior. `},{cite:['r1','r2','r3','r7']},{text:' H'},{text:'2',sub:true},{text:'O; '},{math:{t:'mfrac',c:[{t:'mi',s:'x'},{t:'mn',s:String(i%9+1)}]}},{text:'.'}]},{type:'table',id:'t1',label:'Table 1',caption:[{text:'Independent synthetic values'}],head:[[cell('Group'),cell('Value')]],body:[[cell('Control'),cell('0.83')],[cell('Treatment'),cell('-1.25')]],notes:[{text:'Testing only.'}]}]}]}}
const errors=(xml,html,a)=>parityProblems({xml,html,article:a,readXml});
test('1000 varied article exports agree, and 5000 controlled content changes are detected',()=>{
 for(let i=1;i<=1000;i++){
  const a={...article(i),full_text:full(i)};const {xml}=jatsArticle({journal,article:a});const html=articleBody(a.full_text);
  assert.deepEqual(errors(xml,html,a),[],`clean ${i}`);
  assert.equal(pmcCheck(xml,{pdf:true}).filter(p=>p.level==='must').length,0,`clean PMC ${i}`);
  const edits=[['-1.25 to 0.83','0.83 to -1.25'],['P &lt; 0.05','P &gt; 0.05'],['was not superior','was superior'],['limits -1.25','limits +1.25'],['<td>-1.25</td>','<td>0.83</td>']];
  for(const [from,to] of edits){assert.ok(xml.includes(from),`mutation precondition ${i}: ${from}`);assert.ok(errors(xml.replace(from,to),html,a).length,`missed ${i}: ${from}`);}
 }
});

test('adversarial XML is rejected as a diagnostic instead of throwing from the checker',()=>{
 const a={...article(1),full_text:full(1)};const {xml}=jatsArticle({journal,article:a});
 for(const bad of [xml.replace('<body>','<body>'+ '<x>'.repeat(12000)).replace('</body>','</x>'.repeat(12000)+'</body>'),xml.replace('<body>','<body><x>'),xml.replace('<body>','<body invalid="one" invalid="two">')]){
  const findings=pmcCheck(bad,{pdf:true});assert.ok(findings.some(x=>x.level==='must'&&/not well-formed|local XML checker could not inspect/.test(x.message)));
 }
});
