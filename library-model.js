/* Shared rules for the MySQL service and the local-only browser demo. */
const documentLibrary = (() => {
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const maxBytes = 3 * 1024 * 1024;
  const builtins = ["dashboard","bookingTimeline","motorbikes","equipment","kitchen","maintenanceCalendar","owners","finance","reports","notifications","hr","users","accountVault","documentLibrary","audit","settings"];
  function driveLink(value) {
    let url;
    try { url = new URL(value); } catch { fail("Link Google Drive không hợp lệ."); }
    const id = url.pathname.match(/^\/file\/d\/([\w-]+)(?:\/|$)/)?.[1] || (url.pathname === "/open" && url.searchParams.get("id"));
    if (url.origin !== "https://drive.google.com" || !id || !/^[\w-]+$/.test(id)) fail("Hãy dùng link chia sẻ của một tệp Google Drive.");
    const key = url.searchParams.get("resourcekey");
    return "https://drive.google.com/file/d/" + id + "/preview" + (key ? "?resourcekey=" + encodeURIComponent(key) : "");
  }
  function access(folders, id, user) {
    let level = user.role === "admin" ? 3 : 0;
    const seen = new Set();
    while (id !== "root") {
      const row = folders.find(f => f.id === id);
      if (!row || seen.has(id)) return 0;
      seen.add(id);
      level = Math.max(level, Number(row.acl?.[user.id]) || 0);
      id = row.parent;
    }
    return level;
  }
  function listing(rows, user, users) {
    const folders = rows.filter(r => r.kind === "folder");
    return { admin: user.role === "admin", users: user.role === "admin" ? users.filter(u => u.active && u.role !== "admin").map(({id,name}) => ({id,name})) : [],
      rows: rows.flatMap(({acl, ...r}) => {
        const level = access(folders, r.kind === "folder" ? r.id : r.parent, user);
        return level ? [{...r, level, ...(r.menu ? {parentHidden:!!folders.find(p=>p.id===r.menu.group)?.menu?.hidden} : {}), ...(user.role === "admin" && acl ? {acl} : {})}] : [];
      }) };
  }
  function change(rows, user, users, body, id) {
    const folders = rows.filter(r => r.kind === "folder");
    const parent = body.parent;
    if (body.action === "menu") {
      if (user.role !== "admin") fail("Chỉ Admin được quản lý menu.",403);
      const old = body.id ? folders.find(r=>r.id===body.id && r.menu) : null;
      if (body.id && !old) fail("Menu không tồn tại.",404);
      const key = old?.id || id, group = body.group || "";
      const target = folders.find(r=>r.id===group && r.menu);
      if (group && !builtins.includes(group) && (!target || target.menu.group || group===key)) fail("Menu cha không hợp lệ.");
      if (group && folders.some(r=>r.menu?.group===key)) fail("Chuyển các menu con trước khi đổi cấp.");
      const name=String(body.name || "").trim(), order=Number(body.order);
      if (!name || name.length>80 || !Number.isInteger(order) || order<0 || order>9999) fail("Nhập tên menu và thứ tự từ 0 đến 9999.");
      if (folders.some(r=>r.id!==key && r.menu?.group===group && r.name.toLocaleLowerCase("vi")===name.toLocaleLowerCase("vi"))) fail("Tên menu đã tồn tại ở cấp này.",409);
      const acl=Object.fromEntries(users.filter(u=>u.active && u.role!=="admin" && [1,2,3].includes(body.acl?.[u.id])).map(u=>[u.id,body.acl[u.id]]));
      return {id:key,parent:"root",kind:"folder",name,acl,menu:{group,order,hidden:body.hidden===true},author:user.name,updated:new Date().toISOString()};
    }
    if (parent !== "root" && !folders.some(f => f.id === parent)) fail("Không tìm thấy thư mục.",404);
    if (access(folders,parent,user) < 2) fail("Không có quyền chỉnh sửa thư mục.",403);
    if(body.action==="delete"){
      const item=rows.find(r=>r.id===body.id && r.parent===parent && ["file","drive"].includes(r.kind));
      if(!item || access(folders,parent,user)<3)fail("Không có quyền xóa tệp.",403);
      if(rows.some(r=>r.attachedTo===item.id))fail("Hãy xóa từng tệp đính kèm trước.",409);
      return item;
    }
    if (body.action === "acl") {
      if (user.role !== "admin" || parent === "root") fail("Chỉ Admin được phân quyền thư mục.",403);
      const folder = folders.find(f => f.id === parent);
      const acl = Object.fromEntries(users.filter(u => u.active && u.role !== "admin" && [1,2,3].includes(body.acl?.[u.id])).map(u => [u.id, body.acl[u.id]]));
      return {...folder, acl};
    }
    const name = String(body.name || "").trim();
    if (!name || name.length > 180) fail("Tên phải từ 1 đến 180 ký tự.");
    const attachedTo=body.attachedTo || "";
    if(attachedTo && (!["file","drive"].includes(body.action) || !rows.some(r=>r.id===attachedTo && r.parent===parent && !r.attachedTo && ["file","drive"].includes(r.kind)))) fail("Không tìm thấy tài liệu để đính kèm.",404);
    if (rows.some(r => r.parent === parent && (r.attachedTo || "")===attachedTo && r.name.toLocaleLowerCase("vi") === name.toLocaleLowerCase("vi"))) fail("Tên đã tồn tại.",409);
    const row = {id,parent,name,kind:body.action, updated:new Date().toISOString(), author:user.name};
    if(attachedTo) row.attachedTo=attachedTo;
    if (row.kind === "folder") return {...row,acl:{}};
    if (row.kind === "drive") return {...row,url:driveLink(body.url)};
    if (row.kind !== "file" || !/\.(pdf|png|jpe?g|docx|xlsx)$/i.test(name)) fail("Chỉ nhận PDF, PNG, JPG, DOCX hoặc XLSX.");
    if (typeof body.data !== "string" || !body.data.length || body.data.length > Math.ceil(maxBytes/3)*4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data) || body.data.length%4) fail("Tệp không hợp lệ hoặc vượt 3 MB.");
    if (/\.pdf$/i.test(name) && !body.data.startsWith("JVBERi0")) fail("Nội dung không phải PDF.");
    return row;
  }
  return {maxBytes,access,listing,change};
})();
if (typeof module !== "undefined") module.exports = documentLibrary;
