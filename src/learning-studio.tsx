import { useEffect, useMemo, useState } from "react";
import { BookOpen, Brain, Layers3, ListOrdered, Table2, RotateCcw, ChevronLeft, ChevronRight, CheckCircle2, XCircle, Sparkles, ShieldCheck, Users, Clock3, FileText, Volume2, VolumeX, Trophy, Timer } from "lucide-react";

type Props = { tab:string; data:any; en:boolean; onTabChange:(tab:string)=>void };
const labels = [
  ["summary","الملخص","Summary",BookOpen],["visual","الإنفوجرافيك","Infographic",Brain],
  ["flashcards","بطاقات الحفظ","Flashcards",Layers3],["quiz","الاختبار التفاعلي","Interactive quiz",CheckCircle2],
  ["examTraps","فخاخ الامتحان","Exam traps",ShieldCheck],["parentHelper","دليل وليّ الأمر","Parent guide",Users],
  ["cramCard","بطاقة 5 دقائق","5-minute card",Clock3]
] as const;
const textOf=(v:any)=>typeof v==="string"?v:String(v?.text??"");
const Source=()=> <span className="source-pill">من نص الكتاب</span>;
function Speak({text,label}:{text:any;label?:string}){
 const [supported,setSupported]=useState(false),[active,setActive]=useState(false);
 useEffect(()=>{setSupported(typeof window!=="undefined"&&"speechSynthesis" in window&&"SpeechSynthesisUtterance" in window)},[]);
 if(!supported||!String(text??"").trim())return null;
 const speak=()=>{try{window.speechSynthesis.cancel();const utterance=new SpeechSynthesisUtterance(String(text));utterance.lang=/[\\u0600-\\u06FF]/.test(String(text))?"ar-SA":"en-US";utterance.rate=.92;utterance.onstart=()=>setActive(true);utterance.onend=()=>setActive(false);utterance.onerror=()=>setActive(false);window.speechSynthesis.speak(utterance)}catch{setActive(false)}};
 return <button type="button" className={"speak-button "+(active?"speaking":"")} aria-label={label||"استمع إلى النص"} title={label||"استمع"} onClick={e=>{e.stopPropagation();speak()}}><Volume2 size={16}/></button>
}
function StopSpeech(){if(typeof window!=="undefined"&&"speechSynthesis" in window)window.speechSynthesis.cancel()}
function SummaryListen({text}:{text:string}){const [active,setActive]=useState(false);const supported=typeof window!=="undefined"&&"speechSynthesis" in window;useEffect(()=>()=>StopSpeech(),[]);if(!supported)return null;const play=()=>{StopSpeech();const u=new SpeechSynthesisUtterance(text);u.lang=/[\\u0600-\\u06FF]/.test(text)?"ar-SA":"en-US";u.rate=.9;u.onstart=()=>setActive(true);u.onend=()=>setActive(false);u.onerror=()=>setActive(false);window.speechSynthesis.speak(u)};return <div className="summary-audio"><button className="study-nav" onClick={play}><Volume2 size={17}/> استمع لملخص الدرس</button>{active&&<><span className="audio-active"><i/> جارٍ قراءة الملخص</span><button className="audio-stop" onClick={()=>{StopSpeech();setActive(false)}}><VolumeX size={15}/> إيقاف</button></>}</div>}

const safeDir=(s:any)=>/[\u0600-\u06FF]/.test(String(s??""))?"auto":"ltr";
function Visual({data,en}:{data:any;en:boolean}){
 const [mode,setMode]=useState("mindmap");
 const nodes=Array.isArray(data?.infographic?.nodes)?data.infographic.nodes:[];
 const title=data?.infographic?.title||data?.title||(en?"Lesson map":"خريطة الدرس");
 const modes=[["mindmap","خريطة ذهنية","Mind map",Brain],["steps","خطوات متسلسلة","Steps",ListOrdered],["cards","بطاقات بصرية","Visual cards",Layers3],["comparison","جدول مقارنة","Comparison",Table2]] as const;
 return <div className="space-y-4">
  <div className="flex flex-wrap gap-2" role="group" aria-label={en?"Infographic style":"نمط الإنفوجرافيك"}>
   {modes.map(([id,ar,eng,Icon])=><button key={id} type="button" aria-pressed={mode===id} onClick={()=>setMode(id)} className={"mode-chip "+(mode===id?"active":"")}><Icon size={16}/>{en?eng:ar}</button>)}
  </div>
  <div className={"visual-stage mode-"+mode} dir="rtl">
   <div className="visual-heading"><span className="visual-kicker">HUSSAM • VISUAL LEARNING</span><h3 dir="auto">{title}</h3></div>
   {mode==="mindmap"&&<div className="mindmap-layout">
    <div className="mindmap-center"><span>✦</span><strong dir="auto">{title}</strong></div>
    <svg className="mindmap-lines" viewBox="0 0 1000 120" preserveAspectRatio="none" aria-hidden="true"><path d="M500 0 V35 M125 120 V75 H875 V75 M125 75 V120 M375 75 V120 M625 75 V120 M875 75 V120"/></svg>
    <div className="mindmap-branches">{nodes.map((n:any,i:number)=><article className="visual-node" key={i}><span className="node-number">{String(i+1).padStart(2,"0")}</span><div><div className="node-copy"><div className="audio-line"><b dir="auto">{n.label}</b><Speak text={n.label}/></div><div className="audio-line"><p dir={safeDir(n.detail)}>{n.detail}</p><Speak text={n.detail}/></div><Source/></div></div></article>)}</div>
   </div>}
   {mode==="steps"&&<div className="steps-list">{nodes.map((n:any,i:number)=><article className="step-card" key={i}><span className="step-number">{String(i+1).padStart(2,"0")}</span><div><div className="audio-line"><h4 dir="auto">{n.label}</h4><Speak text={n.label}/></div><div className="audio-line"><p dir={safeDir(n.detail)}>{n.detail}</p><Speak text={n.detail}/></div><Source/></div></article>)}</div>}
   {mode==="cards"&&<div className="visual-card-grid">{nodes.map((n:any,i:number)=><article className={"visual-card visual-card-"+(i%4)} key={i}><span className="card-index">{String(i+1).padStart(2,"0")}</span><span className="card-symbol">{["✦","◈","◎","❖"][i%4]}</span><Source/><div className="audio-line"><h4 dir="auto">{n.label}</h4><Speak text={n.label}/></div><div className="audio-line"><p dir={safeDir(n.detail)}>{n.detail}</p><Speak text={n.detail}/></div></article>)}</div>}
   {mode==="comparison"&&<div className="comparison-wrap"><table className="comparison-table"><thead><tr><th>{en?"Concept":"العنصر"}</th><th>{en?"Explanation":"الشرح"}</th></tr></thead><tbody>{nodes.map((n:any,i:number)=><tr key={i}><th><div className="audio-line"><span dir="auto">{n.label}</span><Speak text={n.label}/></div></th><td><div className="audio-line"><span dir={safeDir(n.detail)}>{n.detail}</span><Speak text={n.detail}/></div></td></tr>)}</tbody></table></div>}
  </div>
 </div>
}
export function Flashcards({items}:{items:any[]}){
 const [index,setIndex]=useState(0),[flipped,setFlipped]=useState(false);
 const current=items[index]; if(!items.length)return <p className="empty-state">لا توجد بطاقات حفظ في هذا الدرس.</p>;
 const move=(n:number)=>{setIndex(Math.max(0,Math.min(items.length-1,n)));setFlipped(false)};
 return <div className="study-panel"><div className="study-progress"><span>بطاقة {index+1} / {items.length}</span><div><i style={{width:((index+1)/items.length*100)+"%"}}/></div></div>
  <button type="button" className={"flip-card "+(flipped?"is-flipped":"")} onClick={()=>setFlipped(v=>!v)} aria-label={flipped?"إظهار السؤال":"قلب البطاقة وإظهار الإجابة"}>
   <span className="flip-label">{flipped?"الإجابة":"السؤال"}</span><div className="flip-main"><strong className="whitespace-pre-line" dir={safeDir(flipped?current.back:current.front)}>{flipped?current.back:current.front}</strong><Speak text={flipped?current.back:current.front}/></div><small>{flipped?"اضغط للعودة إلى السؤال":"اضغط على البطاقة لرؤية الإجابة"}</small>
  </button>
  <div className="flex items-center justify-between gap-3"><button className="study-nav" disabled={index===0} onClick={()=>move(index-1)}><ChevronRight size={17}/> السابق</button><button className="study-nav" disabled={index===items.length-1} onClick={()=>move(index+1)}>التالي <ChevronLeft size={17}/></button></div>
 </div>
}
export function Quiz({items,lessonTitle}:{items:any[];lessonTitle:string}){
 const [answers,setAnswers]=useState<Record<number,number>>({}),[done,setDone]=useState(false),[challenge,setChallenge]=useState(false),[started,setStarted]=useState(0),[elapsed,setElapsed]=useState(0);
 const score=useMemo(()=>items.reduce((n:any,q:any,i:number)=>n+(answers[i]!==undefined&&String(q.options?.[answers[i]])===String(q.answer)?1:0),0),[items,answers]);
 useEffect(()=>{if(!started||done)return;const tick=()=>{const seconds=Math.floor((Date.now()-started)/1000);setElapsed(seconds);if(challenge&&seconds>=60)setDone(true)};tick();const timer=window.setInterval(tick,250);return()=>window.clearInterval(timer)},[started,done,challenge]);
 useEffect(()=>()=>StopSpeech(),[]);
 if(!items.length)return <p className="empty-state">لا توجد أسئلة في هذا الاختبار.</p>;
 const reset=()=>{setAnswers({});setDone(false);setStarted(0);setElapsed(0)};
 const answer=(i:number,j:number)=>{if(done||answers[i]!==undefined)return;const now=Date.now();if(!started)setStarted(now);setAnswers(v=>({...v,[i]:j}));if(Object.keys(answers).length+1>=items.length){setElapsed(started?Math.floor((now-started)/1000):0);setDone(true)}};
 const completed=done||Object.keys(answers).length===items.length;
 const timeLabel=elapsed+" ثانية";
 const challengeUrl=()=>{const msg="🏆 تحدّي حسام التعليمي!\\nالدرس: "+lessonTitle+"\\nدرجتي: "+score+" من "+items.length+"\\nالوقت: "+timeLabel+"\\nأتحداك تحقق نتيجة أفضل! جرّب المنصة بنفسك: https://hussam-infographic.alshakliamohammed04.workers.dev/";window.open("https://wa.me/?text="+encodeURIComponent(msg),"_blank","noopener,noreferrer")};
 return <div className="quiz-stack">
  <div className="quiz-toolbar"><label className="challenge-toggle"><input type="checkbox" checked={challenge} disabled={started>0||done} onChange={e=>setChallenge(e.target.checked)}/><Trophy size={17}/> وضع التحدي (60 ثانية)</label><div className="quiz-clock"><Timer size={16}/><b>{challenge?Math.max(0,60-elapsed):elapsed}</b><span>ثانية {challenge?"متبقية":"منقضية"}</span></div></div>
  {challenge&&<div className="challenge-meter"><i style={{width:Math.min(100,elapsed/60*100)+"%"}}/></div>}
  {items.map((q:any,i:number)=>{const chosen=answers[i],correct=chosen!==undefined&&String(q.options?.[chosen])===String(q.answer);return <article className="quiz-question" key={i}><div className="quiz-q-head"><span>السؤال {i+1}</span><span>{chosen===undefined?"لم تتم الإجابة":correct?"إجابة صحيحة":"إجابة غير صحيحة"}</span></div><h4 className="whitespace-pre-line" dir={safeDir(q.question)}>{q.question}</h4><div className="quiz-options">{(q.options||[]).map((option:string,j:number)=>{const right=String(option)===String(q.answer),selected=chosen===j;return <button key={j} type="button" disabled={chosen!==undefined||done} onClick={()=>answer(i,j)} className={"quiz-option "+(chosen!==undefined&&right?"correct":selected&&!right?"incorrect":"")}><span>{String.fromCharCode(65+j)}</span><b dir={safeDir(option)}>{option}</b>{chosen!==undefined&&right&&<CheckCircle2 size={18}/>}{selected&&!right&&<XCircle size={18}/>}</button>})}</div>{chosen!==undefined&&<div className={"quiz-explanation "+(correct?"right":"wrong")}><b>{correct?"أحسنت! إجابة صحيحة":"راجع الإجابة الصحيحة"}</b><p dir={safeDir(q.explanation)}>{q.explanation}</p></div>}</article>})}
  {completed&&<div className="quiz-result"><Sparkles/><strong>الدرجة: {score} من {items.length}</strong><p>{score===items.length?"ممتاز! إجاباتك كلها صحيحة.":"أحسنت المحاولة؛ راجع الشرح ثم أعد الاختبار."}</p><p className="quiz-time-result">الوقت المستغرق: {timeLabel}</p><div className="quiz-result-actions"><button className="study-nav" onClick={reset}><RotateCcw size={16}/> إعادة الاختبار</button><button className="whatsapp-challenge" onClick={challengeUrl}><Trophy size={17}/> تحدَّ زميلك على واتساب 🏆</button></div></div>}
 </div>
}
function Cram({data}:{data:any}){return <div className="cram-studio"><div className="cram-frame"><div className="cram-brand">HUSSAM • QUICK REVIEW</div><h3 dir="auto">{data.title||"بطاقة 5 دقائق"}</h3><div className="cram-columns"><section><span>01</span><h4>الأفكار الجوهرية</h4>{(data.cramCard?.ideas||[]).map((v:any,i:number)=><p key={i}>{textOf(v)}</p>)}</section><section><span>02</span><h4>الكلمات المفتاحية</h4><div className="keyword-cloud">{(data.cramCard?.keywords||[]).map((v:any,i:number)=><b key={i}>{textOf(v)}</b>)}</div></section><section><span>03</span><h4>تنبيهات سريعة</h4>{(data.cramCard?.warnings||[]).map((v:any,i:number)=><p key={i}>⚑ {textOf(v)}</p>)}</section></div><footer>إنتاج مكتبة أبوحسام الرقمية</footer></div></div>}
export default function LearningStudio({tab,data,en,onTabChange}:Props){
 const title=labels.find(v=>v[0]===tab);
 return <><nav className="lesson-tabs" aria-label={en?"Lesson sections":"أقسام الدرس"}>{labels.map(([id,ar,eng,Icon])=><button key={id} type="button" onClick={()=>onTabChange(id)} aria-current={tab===id?"page":undefined} className={tab===id?"selected":""}><Icon size={17}/><span>{en?eng:ar}</span></button>)}</nav>
 <section className="studio-content"><h2 className="studio-title">{en?title?.[2]:title?.[1]}</h2>
 {tab==="summary"&&<><SummaryListen text={[data.summary?.simple,data.summary?.medium,data.summary?.quick,...(data.summary?.definitions||[]).map(textOf),...(data.summary?.laws||[]).map(textOf)].filter(Boolean).join(". ")}/><h3>ملخص مبسط</h3><div className="audio-line"><p dir={safeDir(data.summary?.simple)}>{data.summary?.simple}</p><Speak text={data.summary?.simple}/></div><h3>شرح متوسط</h3><div className="audio-line"><p dir={safeDir(data.summary?.medium)}>{data.summary?.medium}</p><Speak text={data.summary?.medium}/></div><h3>مراجعة سريعة</h3><div className="audio-line"><p dir={safeDir(data.summary?.quick)}>{data.summary?.quick}</p><Speak text={data.summary?.quick}/></div><h3>التعاريف والقوانين</h3>{[...(data.summary?.definitions||[]),...(data.summary?.laws||[])].map((v:any,i:number)=><p key={i}>• {textOf(v)}</p>)}</>}
 {tab==="visual"&&<Visual data={data} en={en}/>}
 {tab==="flashcards"&&<Flashcards items={data.flashcards||[]}/>}
 {tab==="quiz"&&<Quiz items={data.quiz||[]} lessonTitle={data.title||"الدرس"}/>}
 {tab==="examTraps"&&(data.examTraps||[]).map((v:any,i:number)=><article className="trap-card" key={i}><b>{v.trap}</b><p>{v.why}</p><strong>تجنب: {v.avoid}</strong></article>)}
 {tab==="parentHelper"&&<div className="parent-card"><p>{data.parentHelper?.simpleExplanation}</p><p>{data.parentHelper?.analogy}</p>{(data.parentHelper?.questions||[]).map((v:any,i:number)=><article key={i}><b>{v.question}</b><p>{v.answer}</p></article>)}</div>}
 {tab==="cramCard"&&<Cram data={data}/>}
 </section></>
}
