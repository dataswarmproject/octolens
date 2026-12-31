// Single entry point for GitHub repository, file and README views.
const OctoWorkspace = (() => {
  const commands = [
    ['overview','Repository health','Activity, releases and maintenance'],
    ['files','Browse files','Files, dependencies and README'],
    ['compare','Compare projects','Scores, weights and sensitivity'],
    ['library','Research library','Saved projects, collections and notes'],
    ['annotation','Annotate selection','Save a private quote or file link'],
    ['graph','Knowledge graph','Explore shared contributors and packages'],
    ['watch','Watchlist','Change history and activity'],
    ['ask','Ask locally','Search and optional Ollama tools']
  ];
  function current() {
    const [owner,name,section]=location.pathname.split('/').filter(Boolean);
    if (!owner || !name || (section && !['blob','tree','releases','issues','pull','commit'].includes(section))) return '';
    if (!document.querySelector('#repo-content-pjax-container, .repository-content, #code-tab, meta[name="octolytics-dimension-repository_nwo"], a[href$="/pulls"]')) return '';
    return owner+'/'+name;
  }
  function selection() {
    const sel=window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed || !sel.anchorNode?.parentElement?.closest('main, .repository-content, [role=main]')) return '';
    return sel.toString().trim().slice(0,400);
  }
  function open(view='overview',id=current(),ids=[],quote='') {
    const root=document.documentElement;
    const scheme=getComputedStyle(root).colorScheme;
    const theme=['dark','light'].includes(scheme)?scheme:root.dataset.colorMode;
    return chrome.runtime.sendMessage({type:'OPEN_RESEARCH',id,view,ids,quote,theme,
      path:view==='annotation'?location.pathname+location.hash:''});
  }
  function palette() {
    const id=current();
    if (!id || document.getElementById('ol-palette')) return;
    const quote=selection();
    const dialog=document.createElement('dialog');
    dialog.id='ol-palette';
    dialog.setAttribute('aria-label','OctoLens commands');
    const input=document.createElement('input');
    input.placeholder='Search OctoLens commands';
    input.setAttribute('aria-label',input.placeholder);
    const list=document.createElement('div');
    dialog.append(input,list);
    const update=()=>{
      list.replaceChildren();
      const choices=commands.filter(c=>c.join(' ').toLowerCase().includes(input.value.trim().toLowerCase()));
      if (!choices.length) list.textContent='No matching commands.';
      for (const [view,title,detail] of choices) {
        const b=document.createElement('button');
        b.type='button';
        const sub=document.createElement('span');
        sub.textContent=detail;
        b.append(title,sub);
        b.onclick=()=>{ dialog.close(); void open(view,id,[],view==='annotation'?quote:''); };
        list.append(b);
      }
    };
    input.oninput=update;
    dialog.onkeydown=e=>{
      const buttons=[...list.querySelectorAll('button')];
      if (e.key==='Enter' && e.target===input) buttons[0]?.click();
      if (['ArrowDown','ArrowUp'].includes(e.key) && buttons.length) {
        e.preventDefault();
        const i=buttons.indexOf(e.target);
        buttons[(i+(e.key==='ArrowDown'?1:i<0?0:-1)+buttons.length)%buttons.length].focus();
      }
    };
    dialog.onclose=()=>dialog.remove();
    dialog.onclick=e=>{if (e.target===dialog) dialog.close();};
    document.body.append(dialog);
    update();
    dialog.showModal();
    input.focus();
  }
  document.addEventListener('keydown',e=>{
    if (e.altKey && e.shiftKey && e.code==='KeyK' && current()) {
      e.preventDefault();
      palette();
    }
  });

  async function mark() {
    if (!CSS.highlights) return;
    CSS.highlights.delete('octolens');
    const id=current().toLowerCase();
    if (!id) return;
    const {researchData={}}=await chrome.storage.local.get('researchData');
    const quotes=(researchData.annotations||[]).filter(a=>a.id===id && a.quote &&
      a.path.split('#')[0]===location.pathname).map(a=>a.quote);
    if (!quotes.length) return;
    const root=document.querySelector('article.markdown-body, [data-testid="readme"], .react-code-lines, main');
    if (!root) return;
    const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const ranges=[];
    let node;
    while ((node=walker.nextNode()) && ranges.length<100) {
      for (const q of quotes) {
        const start=node.data.indexOf(q);
        if (start<0) continue;
        const r=new Range();
        r.setStart(node,start);
        r.setEnd(node,start+q.length);
        ranges.push(r);
      }
    }
    CSS.highlights.set('octolens',new Highlight(...ranges));
  }
  chrome.storage.onChanged.addListener((changes,area)=>{
    if (area==='local' && changes.researchData) void mark();
  });
  for (const event of ['turbo:load','soft-nav:success','popstate','hashchange']) window.addEventListener(event,()=>setTimeout(mark,400));
  setTimeout(mark,600);
  return {open,palette};
})();
