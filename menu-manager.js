customElements.define("coco-menu-manager",class extends HTMLElement{
  async connectedCallback(){
    if(state.user?.role!=="admin")return;
    this.textContent="Đang tải menu…";
    this.onclick=e=>{
      const b=e.target.closest("button");
      if(b?.hasAttribute("data-new"))this.edit();
      if(b?.dataset.edit)this.edit(this.rows.find(r=>r.id===b.dataset.edit));
      if(b?.hasAttribute("data-cancel"))this.draw();
    };
    this.onsubmit=e=>{e.preventDefault();this.save(e.target).catch(err=>showToast(err.message));};
    try{
      const data=await libraryOperation();
      this.rows=data.rows.filter(r=>r.menu).sort((a,b)=>a.menu.order-b.menu.order||a.name.localeCompare(b.name,"vi"));
      this.users=data.users;
      this.draw();
    }catch(e){this.textContent=e.message;}
  }
  parentName(group){return this.rows.find(r=>r.id===group)?.name || menuItem(group)?.[1] || "Menu chính";}
  draw(){
    const h=escapeHtmlAttribute;
    this.innerHTML='<header class="lib-head"><div><small>Quản trị cấu hình</small><h2>Quản lý menu</h2></div><button class="primary" data-new>+ Thêm menu</button></header><div class="lib-form"></div><section class="menu-admin-list">'+
      (this.rows.map(r=>'<div class="menu-admin-row"><div><strong>'+h(r.name)+'</strong><small>'+h(this.parentName(r.menu.group))+' · Thứ tự '+r.menu.order+' · '+(r.menu.hidden?"Đã ẩn":r.parentHidden?"Ẩn theo menu cha":"Đang hiện")+'</small></div><button data-edit="'+h(r.id)+'">Chỉnh sửa</button></div>').join("")||'<p>Chưa có menu thư viện.</p>')+'</section>';
  }
  edit(row){
    this.draw();
    const h=escapeHtmlAttribute;
    const parents=[...menuTree.map(p=>[p.key,menuLabel(p.key)]),...this.rows.filter(p=>!p.menu.group && p.id!==row?.id).map(p=>[p.id,p.name])];
    const hasChildren=this.rows.some(p=>p.menu.group===row?.id);
    this.querySelector(".lib-form").innerHTML='<form><h3>'+(row?"Chỉnh sửa menu":"Thêm menu thư viện")+'</h3><label>Tên menu<input required name="name" maxlength="80" value="'+h(row?.name)+'"></label><label>Vị trí<select name="group"><option value="">Menu chính</option>'+
      (hasChildren?'':parents.map(([id,name])=>'<option value="'+h(id)+'" '+(row?.menu.group===id?'selected':'')+'>Menu con của '+h(name)+'</option>').join(""))+'</select></label><label>Thứ tự trong các menu tự tạo (số nhỏ đứng trước)<input name="order" type="number" min="0" max="9999" required value="'+(row?.menu.order??10)+'"></label><label class="menu-toggle"><input type="checkbox" name="hidden" '+(row?.menu.hidden?'checked':'')+'>Ẩn khỏi thanh menu</label><h3>Quyền truy cập thư viện</h3>'+
      (this.users.map(u=>'<label>'+h(u.name)+'<select data-user="'+h(u.id)+'">'+["Không cấp quyền","Được xem","Được xem và thêm","Xem, thêm và xóa"].map((s,i)=>'<option value="'+i+'" '+((row?.acl?.[u.id]||0)===i?'selected':'')+'>'+s+'</option>').join("")+'</select></label>').join("")||'<p>Chưa có nhân viên đang hoạt động.</p>')+
      '<div class="lib-actions"><button type="button" data-cancel>Hủy</button><button class="primary" type="submit">Lưu menu</button></div></form>';
    this.editId=row?.id;
    this.querySelector("input").focus();
  }
  async save(form){
    const b=form.querySelector("[type=submit]");
    if(b.disabled)return;
    b.disabled=true;
    try{
      const f=new FormData(form);
      await libraryOperation({action:"menu",id:this.editId,name:f.get("name"),group:f.get("group"),order:Number(f.get("order")),hidden:f.has("hidden"),acl:Object.fromEntries([...form.querySelectorAll("[data-user]")].map(s=>[s.dataset.user,Number(s.value)]))});
      customMenuOwner=null;
      await loadMenuNavigation();
      if(this.isConnected)render();
      showToast("Đã lưu menu.");
    }finally{b.disabled=false;}
  }
});
