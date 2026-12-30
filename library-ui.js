(() => {
  let localStore;
  function localDb() {
    return localStore ||= new Promise((resolve,reject) => {
      const req = indexedDB.open("coco-document-library",1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore("rows",{keyPath:"id"});
        req.result.createObjectStore("files");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function localOp(user,users,action,body) {
    const db = await localDb();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(["rows","files"],action==="save"?"readwrite":"readonly");
      const rows = tx.objectStore("rows"), files = tx.objectStore("files");
      let result;
      const req = rows.getAll();
      req.onsuccess = () => {
        try {
          const list = documentLibrary.listing(req.result,user,users);
          if (action==="list") result=list;
          else if (action==="save") {
            const row=documentLibrary.change(req.result,user,users,body,crypto.randomUUID());
            if(body.action==="delete"){rows.delete(row.id);files.delete(row.id);}else rows.put(row);
            if (body.action==="file") files.put(body.data,row.id);
            result={id:row.id};
          } else {
            if (!list.rows.some(r=>r.id===body && r.kind==="file")) throw Error("Không có quyền đọc tệp.");
            const file=files.get(body);
            file.onsuccess=()=>{result=file.result;};
          }
        } catch(e) {tx.abort();reject(e);}
      };
      tx.oncomplete=()=>resolve(result);
      tx.onabort=()=>reject(tx.error || Error("Chưa lưu được tài liệu trên máy."));
    });
  }
  const esc = s => escapeHtmlAttribute(s);
  window.libraryOperation = (body) => !isProductionHost() && !apiState.enabled
    ? localOp(state.user,getDb().users,body?"save":"list",body)
    : apiRequest("/library",body?{method:"POST",body:JSON.stringify(body)}:{});
  class Library extends HTMLElement {
    async connectedCallback() {
      this.base=this.getAttribute("library") || "root";
      this.folder=this.base; this.selected=""; this.query=""; this.type="";
      this.local=!isProductionHost() && !apiState.enabled;
      this.onclick=e=>this.clickItem(e).catch(err=>showToast(err.message));
      this.onsubmit=e=>{e.preventDefault();this.save(e.target).catch(err=>showToast(err.message));};
      this.oninput=e=>{if(e.target.name==="search" || e.target.name==="filter"){
        this.query=this.querySelector('[name=search]').value; this.type=this.querySelector('[name=filter]').value; this.drawList();
      }};
      this.innerHTML="<p>Đang tải thư viện…</p>";
      try {await this.load();} catch(e){this.textContent=e.message;}
    }
    disconnectedCallback(){this.release();}
    release(){if(this.blob) URL.revokeObjectURL(this.blob); this.blob="";}
    async load(){
      this.data=this.local ? await localOp(state.user,getDb().users,"list") : await apiRequest("/library");
      if(this.base!=="root"){
        const all=new Map(this.data.rows.map(r=>[r.id,r]));
        if(!all.get(this.base)?.menu)throw Error("Không có quyền mở thư viện.");
        this.data.rows=this.data.rows.filter(r=>{
          let cur=r;
          while(cur && cur.id!==this.base)cur=all.get(cur.parent);
          return !!cur;
        });
      }
      if(this.isConnected) this.draw();
    }
    tree(parent,depth=0){
      return this.data.rows.filter(r=>r.kind==="folder" && (r.parent===parent || (parent==="root" && r.parent!=="root" && !this.data.rows.some(p=>p.id===r.parent)))).map(r=>
        '<button class="lib-node '+(this.folder===r.id?'chosen':'')+'" style="padding-left:'+Math.min(depth+1,8)*12+'px" data-folder="'+esc(r.id)+'">▸ '+esc(r.name)+'</button>'+this.tree(r.id,depth+1)).join("");
    }
    draw(){
      this.release();
      const f=this.data.rows.find(r=>r.id===this.folder), editable=f?f.level>=2:this.data.admin;
      this.innerHTML='<header class="lib-head"><div><small>Quản trị cấu hình</small><h2>Thư viện tài liệu</h2></div><div class="lib-actions">'+(editable?'<button data-mode="folder">+ Thư mục con</button><button data-mode="drive">Gắn link Drive</button><button class="primary" data-mode="file">Tải tệp lên</button>':'')+(f && this.data.admin?'<button data-mode="acl">Phân quyền</button>':'')+'</div></header><div class="lib-form"></div><div class="lib-layout"><aside><h3>Thư mục</h3><button data-folder="root" class="lib-node">Thư viện tài liệu</button>'+this.tree("root")+'</aside><section><h3>'+esc(f?.name || "Thư viện tài liệu")+'</h3><input name="search" aria-label="Tìm tài liệu" placeholder="Tìm tài liệu..." value="'+esc(this.query)+'"><select name="filter" aria-label="Loại tài liệu"><option value="">Tất cả loại</option><option value="pdf">PDF</option><option value="drive">Google Drive</option><option value="file">Tệp tải lên</option></select><div class="lib-list"></div></section><section class="lib-preview"><p>Chọn tài liệu để xem.</p></section></div>';
      if(this.base!=="root"){
        const base=this.data.rows.find(r=>r.id===this.base);
        this.querySelector(".lib-head h2").textContent=base.name;
        this.querySelector(".lib-layout aside").innerHTML='<h3>Thư mục</h3><button data-folder="'+esc(base.id)+'" class="lib-node">'+esc(base.name)+'</button>'+this.tree(base.id);
      }
      this.querySelector('[name=filter]').value=this.type;
      this.drawList();
      if(this.selected) this.preview().catch(e=>showToast(e.message));
    }
    drawList(){
      const rows=this.data.rows.filter(r=> !r.attachedTo && (r.parent===this.folder || (this.folder==="root" && !this.data.rows.some(p=>p.id===r.parent))) && r.name.toLocaleLowerCase("vi").includes(this.query.trim().toLocaleLowerCase("vi")) && (!this.type || r.kind===this.type || (this.type==="pdf" && /\.pdf$/i.test(r.name))));
      this.querySelector(".lib-list").innerHTML=rows.map(r=>'<button class="lib-row '+(this.selected===r.id?'chosen':'')+'" '+(r.kind==="folder"?'data-folder':'data-doc')+'="'+esc(r.id)+'"><small>'+({folder:"Thư mục",drive:"Google Drive",file:"Tệp"}[r.kind])+'</small>'+esc(r.name)+'</button>').join("") || '<p>Không có mục phù hợp.</p>';
    }
    async preview(){
      const row=this.data.rows.find(r=>r.id===this.selected); if(!row)return;
      this.release();
      let url=row.url, pdf=/\.pdf$/i.test(row.name);
      if(row.kind==="file"){
        if(this.local){
          const str=atob(await localOp(state.user,getDb().users,"read",row.id));
          if(!this.isConnected || this.selected!==row.id)return;
          url=this.blob=URL.createObjectURL(new Blob([Uint8Array.from(str,s=>s.charCodeAt(0))],{type:pdf?"application/pdf":"application/octet-stream"}));
        } else url="/api/library/"+encodeURIComponent(row.id);
      }
      this.querySelector(".lib-preview").innerHTML='<h3>'+esc(row.name)+'</h3><small>'+esc(row.author)+' · '+esc(new Date(row.updated).toLocaleDateString("vi-VN"))+'</small><p><a href="'+esc(url)+'" '+(row.kind==="drive"?'target="_blank" rel="noopener noreferrer"':'download="'+esc(row.name)+'"')+'>'+(row.kind==="drive"?'Mở trên Google Drive':'Tải bản gốc')+'</a></p>'+((row.kind==="drive"||pdf)?'<iframe title="Xem tài liệu" src="'+esc(url)+'"></iframe>':'<p>Tải bản gốc để mở bằng ứng dụng phù hợp.</p>');
      const panel=this.querySelector(".lib-preview");
      const owner=row.attachedTo?this.data.rows.find(r=>r.id===row.attachedTo):row;
      if(!owner)return;
      const files=this.data.rows.filter(r=>r.attachedTo===owner.id);
      if(row.level>=3)panel.insertAdjacentHTML("beforeend",'<button class="danger" data-remove="'+esc(row.id)+'">Xóa khỏi thư viện</button>');
      if(owner.level>=2)panel.insertAdjacentHTML("beforeend",'<button data-mode="links" data-owner="'+esc(owner.id)+'">Gắn nhiều link Drive</button>');
      panel.insertAdjacentHTML("afterbegin",'<div><strong>'+esc(owner.name)+'</strong><p>Tệp đính kèm ('+files.length+')</p><div class="lib-actions">'+(owner.level>=2?'<button data-mode="attach" data-owner="'+esc(owner.id)+'">+ Thêm tệp đính kèm</button>':'')+(row.attachedTo?'<button data-doc="'+esc(owner.id)+'">Xem tài liệu chính</button>':'')+'</div>'+files.map(r=>'<button class="lib-row '+(r.id===row.id?'chosen':'')+'" data-doc="'+esc(r.id)+'">'+esc(r.name)+'</button>').join("")+'</div>');
    }
    async clickItem(e){
      const b=e.target.closest("button"); if(!b || b.type==="submit" && b.closest("form") && !b.dataset.cancel)return;
      if(b.dataset.remove){
        const r=this.data.rows.find(x=>x.id===b.dataset.remove);
        if(r && confirm("Xóa "+r.name+" khỏi thư viện?")){
          await libraryOperation({action:"delete",parent:r.parent,id:r.id});
          this.selected=r.attachedTo||"";await this.load();showToast("Đã xóa khỏi thư viện.");
        }
        return;
      }
      if(b.dataset.folder){this.folder=b.dataset.folder;this.selected="";this.query="";this.type="";this.draw();}
      if(b.dataset.doc){this.selected=b.dataset.doc;this.drawList();await this.preview();}
      const box=this.querySelector(".lib-form");
      if(b.hasAttribute("data-cancel"))box.replaceChildren();
      const mode=b.dataset.mode; if(!mode)return;
      const f=this.data.rows.find(r=>r.id===this.folder);
      const fields=mode==="acl" ? '<p>Quyền cấp ở thư mục cha vẫn có hiệu lực trong thư mục con.</p>'+this.data.users.map(u=>'<label>'+esc(u.name)+'<select data-employee="'+esc(u.id)+'">'+["Không cấp thêm","Được xem","Được xem và thêm","Xem, thêm và xóa"].map((v,i)=>'<option value="'+i+'" '+(i===(f.acl?.[u.id]||0)?"selected":"")+'>'+v+'</option>').join("")+'</select></label>').join("") :
        mode==="file"||mode==="attach"?'<label>Chọn tệp (tối đa 3 MB mỗi tệp)<input type="file" name="file" multiple accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" required></label>':
        '<label>'+ (mode==="folder"?"Tên thư mục":"Tên tài liệu")+'<input name="name" maxlength="180" required></label>'+(mode==="drive"?'<label>Link chia sẻ tệp Google Drive<input type="url" name="url" required></label><small>Người xem cũng cần có quyền mở tệp trên Drive.</small>':'');
      box.innerHTML='<form data-kind="'+mode+'"><h3>'+esc(b.textContent.replace(/^\+ /,""))+' · '+esc(f?.name||"Thư viện tài liệu")+'</h3>'+fields+'<div class="lib-actions"><button type="button" data-cancel>Hủy</button><button type="submit" class="primary">Lưu</button></div></form>';
      if(mode==="links"){
        box.innerHTML='<form data-kind="links"><label>Mỗi dòng: Tên hồ sơ | Link Google Drive<textarea name="links" rows="5" required></textarea></label><button type="submit">Lưu liên kết</button></form>';
        box.querySelector("form").dataset.owner=b.dataset.owner;
      }
      if(mode==="attach"){
        box.querySelector("form").dataset.owner=b.dataset.owner;
        box.querySelector("h3").textContent="Thêm tệp đính kèm · "+this.data.rows.find(r=>r.id===b.dataset.owner).name;
      }
      box.querySelector("input,select,textarea")?.focus();
    }
    async save(form){
      const button=form.querySelector("[type=submit]"); if(button.disabled)return;
      button.disabled=true;
      try {
        const action=form.dataset.kind, fields=new FormData(form);
        const body={action,parent:this.folder,name:fields.get("name"),url:fields.get("url")};
        if(action==="acl")body.acl=Object.fromEntries([...form.querySelectorAll("[data-employee]")].map(s=>[s.dataset.employee,Number(s.value)]));
        if(action==="links"){
          const owner=this.data.rows.find(r=>r.id===form.dataset.owner), errors=[];
          for(const line of fields.get("links").split(/\r?\n/).filter(s=>s.trim())){
            const [name,url]=line.split("|").map(s=>s.trim());
            try{await libraryOperation({action:"drive",parent:owner.parent,attachedTo:owner.id,name,url});}catch(e){errors.push(line+": "+e.message);}
          }
          this.selected=owner.id;await this.load();
          if(errors.length)this.querySelector(".lib-form").textContent=errors.join("; ");
          else showToast("Đã gắn các liên kết.");return;
        }
        if(action==="file" || action==="attach"){
          const owner=this.data.rows.find(r=>r.id===form.dataset.owner);
          const files=fields.getAll("file"), errors=[];
          let saved=0;
          for(const file of files){
            try{
              if(!file.size || file.size>documentLibrary.maxBytes)throw Error("Tệp rỗng hoặc vượt 3 MB.");
              button.textContent="Đang lưu "+(saved+errors.length+1)+"/"+files.length;
              const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(",")[1]);r.onerror=()=>reject(Error("Không đọc được tệp."));r.readAsDataURL(file);});
              const result=await libraryOperation({action:"file",parent:owner?.parent||body.parent,attachedTo:form.dataset.owner,name:file.name,data});
              this.selected=owner?.id||result.id;saved++;
            }catch(err){errors.push(file.name+": "+err.message);}
          }
          await this.load();
          const message="Đã lưu "+saved+"/"+files.length+" tệp.";
          if(errors.length){const p=document.createElement("p");p.textContent=message+" "+errors.join("; ");this.querySelector(".lib-form").append(p);}
          showToast(message);return;
        }
        const result=this.local?await localOp(state.user,getDb().users,"save",body):await apiRequest("/library",{method:"POST",body:JSON.stringify(body)});
        if(action==="folder"){this.folder=result.id;this.selected="";} else if(action!=="acl")this.selected=result.id;
        await this.load();showToast("Đã lưu.");
      }finally{button.disabled=false;}
    }
  }
  customElements.define("coco-document-library",Library);
})();
