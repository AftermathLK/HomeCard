import type { FoldType, SurfaceId } from '@homecard/shared';

export interface EcardHtmlInput {
  title: string;
  widthIn: number;
  heightIn: number;
  fold: FoldType;
  themeBg: string;
  themeAccent: string;
  /** Trimmed, metadata-scrubbed surface images as data:image/* URIs. */
  surfaces: Partial<Record<SurfaceId, string>>;
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHex(raw: string, fallback: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : fallback;
}

function safeDataUri(raw: string | undefined): string {
  if (!raw) return '';
  return /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(raw) ? raw : '';
}

/**
 * Builds a single, completely self-contained, zero-dependency interactive HTML e-card.
 * Recipients open the file offline in any browser to flip flat cards or open folded cards in 3D,
 * with zero external network requests and zero server exposure.
 */
export function buildInteractiveEcardHtml(input: EcardHtmlInput): string {
  const title = escapeHtml(input.title.trim() || 'Greeting Card');
  const w = Math.max(1, Number(input.widthIn) || 5);
  const h = Math.max(1, Number(input.heightIn) || 7);
  const folded = input.fold === 'folded';
  const sideFold = w <= h;
  const bg = safeHex(input.themeBg, '#faf7f2');
  const accent = safeHex(input.themeAccent, '#8b4a3a');

  const front = safeDataUri(input.surfaces.front);
  const back = safeDataUri(input.surfaces.back);
  const insideLeft = safeDataUri(input.surfaces['inside-left']);
  const insideRight = safeDataUri(input.surfaces['inside-right']);
  const hasBack = !!back || folded;
  const hasInside = folded && (!!insideLeft || !!insideRight);

  const imgTag = (src: string, alt: string) =>
    src
      ? `<img src="${src}" alt="${escapeHtml(alt)}" draggable="false">`
      : `<div class="blank"><span>${escapeHtml(alt)}</span></div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  :root{--bg:${bg};--accent:${accent};--w:${w};--h:${h}}
  *{box-sizing:border-box;margin:0;padding:0}
  html,body{height:100%;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;overflow:hidden;user-select:none;-webkit-user-select:none}
  body{display:flex;flex-direction:column;align-items:center;justify-content:center;background:radial-gradient(circle at 50% 35%,#e7dfd4 0%,#cfc3b2 100%);color:#231f1b;transition:background .35s ease}
  body.studio{background:radial-gradient(circle at 50% 30%,#f7f5f1 0%,#e6e2da 100%)}
  .stage{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;perspective:2200px;padding:72px 24px 88px}
  .card-wrap{position:relative;cursor:pointer;transform-style:preserve-3d;transition:transform .72s cubic-bezier(.22,.61,.36,1)}
  .card-wrap.tilted{transform:rotate(-2deg)}
  .card-wrap.flipped{transform:rotateY(180deg)}
  .card-wrap.tilted.flipped{transform:rotate(-2deg) rotateY(180deg)}
  .face{position:absolute;inset:0;backface-visibility:hidden;-webkit-backface-visibility:hidden;border-radius:3px;overflow:hidden;background:#fff;box-shadow:0 22px 50px rgba(28,22,16,.28),0 4px 12px rgba(28,22,16,.14)}
  .face.back{transform:rotateY(180deg)}
  .face img,.panel img{width:100%;height:100%;object-fit:cover;display:block}
  .blank{width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#fbf9f6;color:#a0978c;font-size:13px;letter-spacing:.04em}
  .spread{display:none;position:relative;border-radius:3px;overflow:hidden;background:#fff;box-shadow:0 24px 56px rgba(28,22,16,.3),0 4px 14px rgba(28,22,16,.14);cursor:pointer}
  .spread.open{display:flex;flex-direction:${sideFold ? 'row' : 'column'}}
  .spread .panel{position:relative;overflow:hidden;flex:1 1 0}
  .crease{position:absolute;pointer-events:none;z-index:2;${
    sideFold
      ? 'top:0;bottom:0;left:50%;width:28px;transform:translateX(-50%);background:linear-gradient(to right,transparent,rgba(0,0,0,.14) 48%,rgba(255,255,255,.35) 52%,transparent)'
      : 'left:0;right:0;top:50%;height:28px;transform:translateY(-50%);background:linear-gradient(to bottom,transparent,rgba(0,0,0,.14) 48%,rgba(255,255,255,.35) 52%,transparent)'
  }}
  .bar{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);display:flex;gap:8px;padding:6px 8px;border-radius:999px;background:rgba(255,255,255,.92);backdrop-filter:blur(10px);box-shadow:0 8px 28px rgba(0,0,0,.16);border:1px solid rgba(0,0,0,.08);z-index:10}
  button{appearance:none;border:1px solid rgba(0,0,0,.12);background:#fff;color:#231f1b;font:500 13px/1 system-ui,-apple-system,sans-serif;padding:8px 14px;border-radius:999px;cursor:pointer;transition:background .15s,border-color .15s,color .15s}
  button:hover{background:#f5f2ec;border-color:rgba(0,0,0,.22)}
  button.on{background:var(--accent);border-color:var(--accent);color:#fff}
  .hint{position:fixed;top:16px;left:50%;transform:translateX(-50%);font-size:12px;color:rgba(35,31,27,.62);background:rgba(255,255,255,.72);padding:5px 12px;border-radius:999px;backdrop-filter:blur(6px)}
</style>
</head>
<body>
<div class="hint">${title}</div>
<div class="stage" id="stage">
  <div class="card-wrap tilted" id="card" role="button" tabindex="0" aria-label="Flip card">
    <div class="face front">${imgTag(front, 'Card front')}</div>
    <div class="face back">${imgTag(back, 'Card back')}</div>
  </div>
  ${
    hasInside
      ? `<div class="spread" id="spread" role="button" tabindex="0" aria-label="Close card">
    <div class="panel">${imgTag(insideLeft, 'Inside left')}</div>
    <div class="panel">${imgTag(insideRight, 'Inside right')}</div>
    <div class="crease"></div>
  </div>`
      : ''
  }
</div>
<div class="bar">
  ${hasInside ? '<button id="btnOpen" type="button">Open card</button>' : ''}
  ${hasBack ? '<button id="btnFlip" type="button">Flip over</button>' : ''}
  <button id="btnScene" type="button">Studio light</button>
</div>
<script>
(function(){
  var W=${w},H=${h},sideFold=${sideFold ? 'true' : 'false'};
  var card=document.getElementById('card'),spread=document.getElementById('spread'),stage=document.getElementById('stage');
  var btnOpen=document.getElementById('btnOpen'),btnFlip=document.getElementById('btnFlip'),btnScene=document.getElementById('btnScene');
  var flipped=false,opened=false,studio=false;
  function layout(){
    var sw=Math.max(240,stage.clientWidth-48),sh=Math.max(240,stage.clientHeight-160);
    var s1=Math.min((sw*.82)/W,(sh*.9)/H);
    card.style.width=Math.round(W*s1)+'px';
    card.style.height=Math.round(H*s1)+'px';
    if(spread){
      var aw=sideFold?W*2:W,ah=sideFold?H:H*2;
      var s2=Math.min((sw*.92)/aw,(sh*.92)/ah);
      spread.style.width=Math.round(aw*s2)+'px';
      spread.style.height=Math.round(ah*s2)+'px';
    }
  }
  function render(){
    card.style.display=opened?'none':'block';
    if(spread) spread.classList.toggle('open',opened);
    card.classList.toggle('flipped',flipped);
    card.classList.toggle('tilted',!studio);
    document.body.classList.toggle('studio',studio);
    if(btnOpen){btnOpen.textContent=opened?'Close card':'Open card';btnOpen.classList.toggle('on',opened);}
    if(btnFlip){btnFlip.style.display=opened?'none':'';btnFlip.textContent=flipped?'Show front':'Flip over';}
    if(btnScene){btnScene.textContent=studio?'Warm desk':'Studio light';}
  }
  function toggleFlip(){if(!opened&&btnFlip){flipped=!flipped;render();}}
  function toggleOpen(){if(spread){opened=!opened;if(opened)flipped=false;render();}}
  card.addEventListener('click',function(){if(spread&&!flipped)toggleOpen();else toggleFlip();});
  if(spread) spread.addEventListener('click',toggleOpen);
  if(btnFlip) btnFlip.addEventListener('click',toggleFlip);
  if(btnOpen) btnOpen.addEventListener('click',toggleOpen);
  btnScene.addEventListener('click',function(){studio=!studio;render();});
  window.addEventListener('keydown',function(e){
    if(e.code==='Space'||e.key==='Enter'){e.preventDefault();if(spread)toggleOpen();else toggleFlip();}
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){toggleFlip();}
    else if(e.key==='Escape'&&opened){opened=false;render();}
  });
  window.addEventListener('resize',layout);
  layout();render();
})();
</script>
</body>
</html>`;
}
