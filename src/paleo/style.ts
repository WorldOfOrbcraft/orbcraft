// Only used inside the atlas shadow root. Host typography and dialog rules cannot override the map.
export const atlasStyle = `
:host {color-scheme:dark; --night:#08131d; --line:#cbe5f02a; --fog:#a6bac9; --bright:#98e7d7; --sand:#f1c196}
*{box-sizing:border-box}
[hidden]{display:none!important}
dialog {font:14px/1.52 system-ui,sans-serif;color:#eef6f8;letter-spacing:.01em;background:var(--night);padding:0;border:1px solid #a4d2e34d;
  border-radius:20px;width:min(96vw,1560px);height:min(94dvh,1020px);max-width:none;max-height:none;margin:auto;box-shadow:0 28px 100px #0009;overflow:hidden}
dialog[open]{display:grid;grid-template-rows:auto minmax(0,1fr);grid-template-columns:minmax(0,1fr)}
dialog::backdrop{background:#01060cce;backdrop-filter:blur(9px)}
button,select,a{color:inherit;font:inherit;touch-action:manipulation}
button,select{display:inline-flex;align-items:center;justify-content:center;background:transparent;border:none;min-height:36px;padding:6px 12px;border-radius:9px;cursor:pointer;white-space:nowrap}
button:hover:not(:disabled),select:hover{background:#e3f6ff15}
button[aria-pressed=true]{background:#95ecd81b;color:var(--bright)}
button:disabled{opacity:.38;cursor:default}
:focus-visible{outline:2px solid var(--bright);outline-offset:-2px}
a{color:var(--bright);text-underline-offset:4px;overflow-wrap:anywhere}
header,nav,footer,.row,.tools,.actions,.steps{display:flex;align-items:center;gap:8px}
header{padding:10px 18px 10px 24px;border-bottom:1px solid var(--line);gap:24px}
strong{font-size:16px;letter-spacing:.03em;white-space:nowrap}
nav{min-width:0;gap:4px;overflow:auto;scrollbar-width:thin}
nav button{color:#b9cad6}
#close{flex:none;margin-left:auto;font-size:25px;line-height:1;padding:6px 10px}
main{display:grid;grid-template-columns:minmax(0,1fr) clamp(290px,26vw,360px);min-height:0}
figure{position:relative;isolation:isolate;display:grid;grid-template-rows:minmax(0,1fr) auto;min-width:0;min-height:0;margin:0;
  background:radial-gradient(ellipse at 50% 42%,#0e293b 0,#061420 47%,#030b13 82%);overflow:hidden}
#map{position:relative;min-height:0;cursor:grab;touch-action:none}
#map:active{cursor:grabbing}
#map canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none}
#map:before{content:"";position:absolute;inset:0;opacity:.65;
  background:radial-gradient(circle 1px at 14% 64%,#cae6ff8f 40%,transparent 80%) 0 0/137px 127px,radial-gradient(circle 1px at 50% 30%,#abcfff88 35%,transparent 65%) 0 0/223px 139px}
.tools{position:absolute;top:16px;left:16px;gap:2px;padding:3px;background:#03121dd9;border:1px solid var(--line);border-radius:12px}
.tools button{font-size:17px;min-width:34px;min-height:32px;padding:2px 7px}
#probe{position:absolute;right:14px;top:17px;max-width:54%;background:#03121de6;font:12px/1.6 ui-monospace,monospace;white-space:pre-line;
  border:1px solid var(--line);border-radius:9px;padding:7px 12px;pointer-events:none}
#locator-note{position:absolute;left:14px;bottom:79px;color:#cedde3;pointer-events:none;font:11px/1.5 system-ui,sans-serif;
  background:#051019cc;border-radius:4px;padding:4px 8px;max-width:calc(100% - 28px)}
#probe:empty{display:none}
footer{justify-content:center;background:#081523a8;padding:13px 24px 16px;border-top:1px solid var(--line);gap:15px}
.steps{min-width:0;flex:1;max-width:680px}
#readout{color:var(--bright);font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:600}
#prev,#next{font-size:19px;border:1px solid var(--line);min-width:34px;line-height:1;padding:0}
#scrub{direction:rtl}
input[type=range]{width:100%;min-width:0;margin:0;height:28px;accent-color:var(--bright);cursor:pointer}
aside{min-width:0;border-left:1px solid var(--line);overflow:auto;overscroll-behavior:contain;padding:26px 24px;scrollbar-width:thin;display:flex;flex-direction:column;gap:15px}
#eyebrow{font-size:11px;text-transform:uppercase;color:var(--bright);letter-spacing:.135em;font-weight:600}
h2{margin:6px 0 0;font-size:clamp(22px,2.15vw,34px);font-weight:500;line-height:1.18;letter-spacing:-.03em;font-variant-numeric:tabular-nums;text-wrap:balance}
p{margin:0;color:var(--fog);text-wrap:pretty}
#status{font:12px/1.6 ui-monospace,monospace;margin-top:10px;min-height:1.6em;color:var(--fog)}
#status[data-error=true]{color:#ffc496}
#why{font-size:13px}
hr{border:0;height:1px;flex:none;background:var(--line);width:100%;margin:1px 0}
.row{justify-content:space-between}
label{display:block}
output{font-variant-numeric:tabular-nums;color:var(--bright)}
select{width:100%;border:1px solid var(--line);background:#102331;padding-left:8px;text-overflow:ellipsis}
.actions{flex-wrap:wrap}
.actions button{font-size:13px;min-height:32px;border:1px solid var(--line);padding:5px 10px}
#pick{color:#06251f;background:var(--bright);font-weight:600}
#measures{font-size:13px;white-space:pre-line;line-height:1.85;font-variant-numeric:tabular-nums;color:var(--sand)}
#legend{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--fog)}
#legend span:before{content:"";display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--key);box-shadow:inset 0 0 0 1px #ffffff40;margin-right:7px}
details{font-size:12px;color:#adc2ce;overflow-wrap:anywhere}
details p{margin-top:8px;white-space:pre-line}
summary{cursor:pointer;color:#d7e4eb}
#sources{display:grid;gap:6px;margin-top:10px}
#compare-wrap,#locator-wrap{min-height:30px;display:flex;align-items:center;gap:8px;cursor:pointer}
#locality{color:var(--bright);font-weight:600}
#initial-note{color:var(--sand);margin-top:8px;font-size:13px;overflow-wrap:anywhere}
.stage-choice{display:grid;grid-template-columns:minmax(0,1fr);flex:none;min-width:0}
.stage-choice:has(select[hidden]){display:none}
.stage-choice>*{grid-area:1/1}
.stage-choice select{min-width:0;height:100%;opacity:0;z-index:1}
.stage-choice span{display:flex;align-items:center;gap:8px;justify-content:space-between;pointer-events:none;
  border:1px solid var(--line);background:#102331;border-radius:9px;padding:7px 10px;min-height:36px;overflow-wrap:anywhere}
.stage-choice span:after{content:'';flex:none;width:6px;height:6px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-2px) rotate(45deg)}
.stage-choice select:hover+span{background:#1a3244}
.stage-choice select:focus-visible+span{outline:2px solid var(--bright);outline-offset:-2px}
.stage-choice select:disabled+span{opacity:.55}
.stage-choice select[hidden]+span{display:none}
#compare,#locator{margin:0;accent-color:var(--bright)}
#credit{font-size:11px;line-height:1.5;margin-top:auto;overflow-wrap:anywhere}
#credit:empty{display:none}
@media(max-width:975px){strong{display:none}header{gap:8px}nav button{padding-inline:8px}}
@media(max-width:780px),(max-height:540px){
  dialog{width:100%;height:100dvh;border:none;border-radius:0}
  header{padding:6px;gap:6px}
  strong{display:none}
  nav{gap:6px;scrollbar-width:none}
  nav button{font-size:12px;padding:4px;letter-spacing:0}
  button,select,.actions button,.tools button,#close,#prev,#next{min-width:40px;min-height:40px}
  .tools{top:8px;left:8px;gap:6px}
  #probe{top:9px;right:8px;font-size:10px;max-width:calc(100% - 208px);white-space:pre-line;overflow-wrap:anywhere;padding:4px 6px}
  input[type=range]{height:40px}
  #levels .actions{margin-top:6px}
  summary,#compare-wrap{min-height:40px;padding:10px 0}
  #sources a{min-height:40px;display:flex;align-items:center}
  #compare{width:24px;height:24px;flex:none}
  aside{gap:10px;padding:14px 18px}
  #locator-note{bottom:64px;left:8px;font-size:10px}
  footer{padding:8px 12px;gap:10px}
  .steps{gap:7px}
  #readout{font-size:11px;max-width:45%;white-space:normal;text-align:right}
}
@media(max-width:480px) and (orientation:portrait) {
  nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));flex:1}
  nav button{min-width:0;padding:4px 2px}
}
@media(max-width:370px) and (orientation:portrait) {
  dialog:lang(en) nav button{font-size:11px}
  #probe{top:62px;max-width:calc(100% - 16px)}
}
@media(max-width:780px) and (orientation:portrait) {
  main{grid-template-columns:100%;grid-template-rows:minmax(45%,1fr) min(40dvh,380px)}
  aside{border-left:none;border-top:1px solid var(--line)}
  h2{font-size:22px}
  #status{margin-top:4px}
}
@media(max-height:540px) and (orientation:landscape){main{grid-template-columns:minmax(0,1fr) min(40vw,302px)}}
`
