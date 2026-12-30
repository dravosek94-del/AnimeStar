const express = require("express");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const db = require("./db");
const router = express.Router();

const authLimit = rateLimit({ windowMs: 15*60*1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const resetLimit = rateLimit({ windowMs: 60*60*1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const commentLimit = rateLimit({ windowMs: 10*60*1000, limit: 8, standardHeaders: true, legacyHeaders: false });
function sendResetEmail(to, link) {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER || !process.env.SMTP_PASS) {
    if (process.env.NODE_ENV === "production") throw new Error("SMTP_NOT_CONFIGURED");
    console.log(`[DEV ONLY] Password reset for ${to}: ${link}`);
    return Promise.resolve();
  }
  const transporter = nodemailer.createTransport({host:process.env.SMTP_HOST,port:Number(process.env.SMTP_PORT||587),secure:String(process.env.SMTP_SECURE)==="true",auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASS}});
  return transporter.sendMail({from:process.env.MAIL_FROM||process.env.SMTP_USER,to,subject:"Восстановление пароля AnimeStar",text:`Чтобы создать новый пароль, откройте ссылку (действует 30 минут): ${link}
Если вы не запрашивали сброс пароля, проигнорируйте письмо.`});
}
function allowedStreamHost(urlString) {
  let u; try { u = new URL(urlString); } catch { return false; }
  const hosts=(process.env.LICENSED_STREAM_HOSTS||"").split(",").map(x=>x.trim().toLowerCase()).filter(Boolean);
  return u.protocol === "https:" && hosts.includes(u.hostname.toLowerCase());
}
function safeUser(u) {
  return { id:u.id, email:u.email, role:u.role, status:u.status,
    vipPermanent:!!u.vip_permanent, vipUntil:u.vip_until,
    vipActive:!!u.vip_permanent || !!(u.vip_until && new Date(u.vip_until).getTime() > Date.now()),
    languages:{interface:u.interface_language||"ru",audio:u.audio_language||"ru",subtitles:u.subtitle_language||"ru"},
    createdAt:u.created_at };
}
function requireAuth(req,res,next) {
  if (!req.session.userId) return res.status(401).json({error:"Требуется вход"});
  const u = db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId);
  if (!u || u.status !== "active") { req.session.destroy(()=>{}); return res.status(401).json({error:"Аккаунт недоступен"}); }
  req.user = u; next();
}
function requireRoot(req,res,next) {
  if (req.user?.role !== "root") return res.status(403).json({error:"Недостаточно прав"});
  next();
}
router.post("/register", authLimit, async (req,res) => {
  const email = String(req.body.email||"").trim().toLowerCase();
  const password = String(req.body.password||"");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({error:"Проверьте email"});
  if (password.length < 12) return res.status(400).json({error:"Пароль должен содержать минимум 12 символов"});
  if (db.prepare("SELECT id FROM users WHERE email=?").get(email)) return res.status(409).json({error:"Аккаунт с таким email уже существует"});
  const hash = await bcrypt.hash(password, 12);
  const result = db.prepare("INSERT INTO users(email,password_hash) VALUES(?,?)").run(email,hash);
  await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
  req.session.userId = Number(result.lastInsertRowid);
  res.status(201).json({user:safeUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.session.userId))});
});
router.post("/login", authLimit, async (req,res) => {
  const email = String(req.body.email||"").trim().toLowerCase();
  const password = String(req.body.password||"");
  const u = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!u || u.status !== "active" || !(await bcrypt.compare(password,u.password_hash))) return res.status(401).json({error:"Email или пароль неверны"});
  await new Promise((resolve,reject)=>req.session.regenerate(err=>err?reject(err):resolve()));
  req.session.userId = u.id;
  res.json({user:safeUser(u)});
});
router.post("/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
router.get("/me",requireAuth,(req,res)=>res.json({user:safeUser(req.user)}));


// Password reset: random one-time token, stored only as SHA-256 hash, expires in 30 minutes.
router.post("/password/forgot", resetLimit, async (req,res) => {
  const email=String(req.body.email||"").trim().toLowerCase();
  const generic={ok:true,message:"Если аккаунт с таким email существует, инструкция отправлена на почту."};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.json(generic);
  const user=db.prepare("SELECT id,email FROM users WHERE email=? AND status='active'").get(email);
  if (!user) return res.json(generic);
  const token=crypto.randomBytes(32).toString("hex");
  const tokenHash=crypto.createHash("sha256").update(token).digest("hex");
  db.prepare("UPDATE password_resets SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL").run(user.id);
  db.prepare("INSERT INTO password_resets(user_id,token_hash,expires_at) VALUES(?,?,?)")
    .run(user.id,tokenHash,new Date(Date.now()+30*60*1000).toISOString());
  const base=(process.env.APP_BASE_URL||"http://localhost:3000").replace(/\/$/,"");
  const link=`${base}/reset-password.html?token=${token}`;
  try { await sendResetEmail(user.email,link); }
  catch(e) { console.error("Password reset email error:",e.message); return res.status(503).json({error:"Почта для восстановления пока не настроена. Администратору нужно настроить SMTP."}); }
  res.json(generic);
});
router.post("/password/reset", resetLimit, async (req,res) => {
  const token=String(req.body.token||""); const password=String(req.body.password||"");
  if (!/^[a-f0-9]{64}$/.test(token) || password.length<12) return res.status(400).json({error:"Ссылка недействительна или пароль короче 12 символов"});
  const hashToken=crypto.createHash("sha256").update(token).digest("hex");
  const row=db.prepare("SELECT * FROM password_resets WHERE token_hash=? AND used_at IS NULL AND expires_at>? ").get(hashToken,new Date().toISOString());
  if (!row) return res.status(400).json({error:"Ссылка истекла или уже использована. Запросите новую."});
  const passHash=await bcrypt.hash(password,12);
  const tx=db.transaction(()=>{db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(passHash,row.user_id);db.prepare("UPDATE password_resets SET used_at=CURRENT_TIMESTAMP WHERE user_id=? AND used_at IS NULL").run(row.user_id);});
  tx(); res.json({ok:true,message:"Пароль изменён. Теперь войдите с новым паролем."});
});

// Featured real anime titles from AniList metadata. This is a discovery catalogue only, not a licensed video library.
router.get("/catalog/featured", async (req,res)=>{
  try {
    const response=await fetch("https://graphql.anilist.co",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({query:`query { Page(page: 1, perPage: 24) { media(type: ANIME, sort: TRENDING_DESC) { id title { romaji english native } description(asHtml: false) coverImage { large } bannerImage genres episodes seasonYear averageScore format status } } }`})});
    if(!response.ok) throw new Error("AniList unavailable");
    const payload=await response.json();
    const results=(payload.data?.Page?.media||[]).map(a=>({anilistId:a.id,title:a.title.english||a.title.romaji||a.title.native,originalTitle:a.title.native,description:(a.description||"").replace(/<[^>]*>/g,"").slice(0,700),cover:a.coverImage?.large||null,banner:a.bannerImage||null,genres:a.genres||[],episodes:a.episodes||null,year:a.seasonYear||null,score:a.averageScore||null,format:a.format||null,status:a.status||null,videoAvailable:false,metadataUrl:`https://anilist.co/anime/${a.id}`}));
    res.json({results,source:"AniList metadata",notice:"Это реальные названия аниме и их метаданные. Полные серии не включены: для просмотра нужны отдельные лицензии и видеопотоки."});
  } catch(e) { res.status(502).json({error:"Не удалось загрузить подборку аниме. Попробуйте позже."}); }
});
// Public anime metadata search uses AniList; it does not provide video streams or distribution rights.
router.get("/catalog/search", async (req,res)=>{
  const q=String(req.query.q||"").trim().slice(0,100);
  if (!q) return res.json({results:[]});
  try {
    const response=await fetch("https://graphql.anilist.co",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({query:`query ($search: String) { Page(perPage: 20) { media(search: $search, type: ANIME, sort: POPULARITY_DESC) { id title { romaji english native } description(asHtml: false) coverImage { large } genres episodes seasonYear averageScore format status } } }`,variables:{search:q}})});
    if (!response.ok) throw new Error("AniList unavailable");
    const payload=await response.json();
    const results=(payload.data?.Page?.media||[]).map(a=>({anilistId:a.id,title:a.title.english||a.title.romaji||a.title.native,originalTitle:a.title.native,description:(a.description||"").replace(/<[^>]*>/g,"").slice(0,700),cover:a.coverImage?.large||null,genres:a.genres||[],episodes:a.episodes||null,year:a.seasonYear||null,score:a.averageScore||null,format:a.format||null,status:a.status||null,videoAvailable:false}));
    res.json({results,source:"AniList metadata",notice:"Каталог содержит метаданные. Просмотр доступен только для тайтлов с подтверждёнными правами и подключённым лицензированным видеопоставщиком."});
  } catch(e) { res.status(502).json({error:"Не удалось получить каталог. Попробуйте позже."}); }
});
router.get("/catalog",(req,res)=>{
  const items=db.prepare("SELECT * FROM catalog_items WHERE active=1 AND rights_confirmed=1 ORDER BY created_at DESC LIMIT 200").all();
  res.json({items:items.map(x=>({id:x.id,anilistId:x.anilist_id,title:x.title,synopsis:x.synopsis,cover:x.cover_url,genres:JSON.parse(x.genres_json),playbackConfigured:true,earlyAccess:!!x.early_access,publicReleaseAt:x.public_release_at,allowedCountries:JSON.parse(x.allowed_countries_json),audioLanguages:JSON.parse(x.audio_languages_json),subtitleLanguages:JSON.parse(x.subtitle_languages_json),maxResolution:x.max_resolution}))});
});
// Public reading is allowed; posting requires a valid registered, signed-in account.
router.get("/catalog/:id/comments",(req,res)=>{
  const itemId=Number(req.params.id);
  const item=db.prepare("SELECT id FROM catalog_items WHERE id=? AND active=1 AND rights_confirmed=1").get(itemId);
  if(!item) return res.status(404).json({error:"Аниме не найдено"});
  const comments=db.prepare(`SELECT c.id,c.body,c.created_at,c.user_id FROM comments c
    WHERE c.catalog_item_id=? ORDER BY c.created_at DESC,c.id DESC LIMIT 100`).all(itemId);
  res.json({comments:comments.map(c=>({id:c.id,body:c.body,createdAt:c.created_at,author:`Пользователь #${c.user_id}`}))});
});
router.post("/catalog/:id/comments",requireAuth,commentLimit,(req,res)=>{
  const itemId=Number(req.params.id);
  const item=db.prepare("SELECT id FROM catalog_items WHERE id=? AND active=1 AND rights_confirmed=1").get(itemId);
  if(!item) return res.status(404).json({error:"Аниме не найдено"});
  const body=String(req.body.body||"").trim();
  if(!body || body.length>1000) return res.status(400).json({error:"Комментарий должен содержать от 1 до 1000 символов"});
  const result=db.prepare("INSERT INTO comments(catalog_item_id,user_id,body) VALUES(?,?,?)").run(itemId,req.user.id,body);
  const comment=db.prepare("SELECT id,body,created_at,user_id FROM comments WHERE id=?").get(Number(result.lastInsertRowid));
  res.status(201).json({comment:{id:comment.id,body:comment.body,createdAt:comment.created_at,author:`Пользователь #${comment.user_id}`}});
});
router.get("/admin/comments",requireAuth,requireRoot,(req,res)=>{
  const comments=db.prepare(`SELECT c.id,c.body,c.created_at,c.catalog_item_id,c.user_id,ci.title
    FROM comments c JOIN catalog_items ci ON ci.id=c.catalog_item_id
    ORDER BY c.created_at DESC,c.id DESC LIMIT 200`).all();
  res.json({comments});
});
router.delete("/admin/comments/:id",requireAuth,requireRoot,(req,res)=>{
  const result=db.prepare("DELETE FROM comments WHERE id=?").run(Number(req.params.id));
  if(!result.changes) return res.status(404).json({error:"Комментарий не найден"});
  db.prepare("INSERT INTO admin_audit(actor_user_id,action,details) VALUES(?,?,?)").run(req.user.id,"delete_comment",JSON.stringify({commentId:Number(req.params.id)}));
  res.json({ok:true});
});

// Playback authorization: only rights-cleared catalog items can be played. Early premieres are VIP-only until public_release_at.
router.get("/catalog/:id/playback",requireAuth,(req,res)=>{
  const item=db.prepare("SELECT * FROM catalog_items WHERE id=? AND active=1 AND rights_confirmed=1").get(Number(req.params.id));
  if(!item) return res.status(404).json({error:"Видео не найдено или недоступно"});
  const vip=!!req.user.vip_permanent || !!(req.user.vip_until && new Date(req.user.vip_until).getTime()>Date.now());
  const earlyWindow=!!item.early_access && item.public_release_at && Date.now()<new Date(item.public_release_at).getTime();
  if(earlyWindow && !vip) return res.status(403).json({error:"Ранний доступ доступен подписчикам VIP. Бесплатный просмотр откроется после официального релиза.",vipRequired:true,publicReleaseAt:item.public_release_at});
  const hostAllowed=allowedStreamHost(item.source_url);
  if(!hostAllowed) return res.status(503).json({error:"Домен видеопоставщика не настроен в списке разрешённых"});
  // FREE may choose 480p without ads or 1080p with ads. VIP gets up to 1080p ad-free.
  const requested=Number(req.query.resolution||480);
  if(![480,1080].includes(requested)) return res.status(400).json({error:"Выберите качество 480p или 1080p."});
  const entitlementCeiling=1080;
  const selectedResolution=Math.min(requested,entitlementCeiling,item.max_resolution);
  const adsAllowed=!vip && selectedResolution>=1080;
  res.json({id:item.id,title:item.title,streamUrl:item.source_url,maxResolution:selectedResolution,selectedResolution,vipActive:vip,adsAllowed,audioLanguages:JSON.parse(item.audio_languages_json),subtitleLanguages:JSON.parse(item.subtitle_languages_json),earlyAccess:earlyWindow,adPolicy:adsAllowed?"free-1080-with-ads":"ad-free"});
});
router.post("/admin/catalog",requireAuth,requireRoot,(req,res)=>{
  const title=String(req.body.title||"").trim().slice(0,200); const sourceUrl=String(req.body.sourceUrl||"").trim();
  const maxResolution=Number(req.body.maxResolution||480);
  const earlyAccess=req.body.earlyAccess===true;
  const publicReleaseAt=req.body.publicReleaseAt?new Date(req.body.publicReleaseAt):null;
  if (!title || !allowedStreamHost(sourceUrl)) return res.status(400).json({error:"Нужно название и HTTPS-ссылка с домена лицензированного поставщика из LICENSED_STREAM_HOSTS."});
  if (![480,720,1080].includes(maxResolution) || req.body.rightsConfirmed!==true) return res.status(400).json({error:"Подтвердите права на распространение и укажите допустимое разрешение."});
  if (earlyAccess && (!publicReleaseAt || Number.isNaN(publicReleaseAt.getTime()) || publicReleaseAt.getTime()<=Date.now())) return res.status(400).json({error:"Для раннего доступа укажите дату и время официального публичного релиза в будущем."});
  const arr=(v)=>Array.isArray(v)?JSON.stringify(v.filter(x=>typeof x==="string").slice(0,80)):"[]";
  const host=new URL(sourceUrl).hostname;
  const result=db.prepare(`INSERT INTO catalog_items(anilist_id,title,synopsis,cover_url,genres_json,source_url,source_host,allowed_countries_json,audio_languages_json,subtitle_languages_json,max_resolution,early_access,public_release_at,rights_confirmed,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
   .run(Number.isInteger(Number(req.body.anilistId))?Number(req.body.anilistId):null,title,String(req.body.synopsis||"").slice(0,4000),String(req.body.coverUrl||"").slice(0,1000),arr(req.body.genres),sourceUrl,host,arr(req.body.allowedCountries),arr(req.body.audioLanguages),arr(req.body.subtitleLanguages),maxResolution,earlyAccess?1:0,earlyAccess?publicReleaseAt.toISOString():null,1,req.user.id);
  res.status(201).json({ok:true,id:Number(result.lastInsertRowid)});
});
router.get("/admin/catalog",requireAuth,requireRoot,(req,res)=>res.json({items:db.prepare("SELECT id,title,source_host,max_resolution,early_access,public_release_at,active,created_at FROM catalog_items ORDER BY created_at DESC LIMIT 200").all()}));
router.post("/admin/catalog/:id/disable",requireAuth,requireRoot,(req,res)=>{const r=db.prepare("UPDATE catalog_items SET active=0 WHERE id=?").run(Number(req.params.id));if(!r.changes)return res.status(404).json({error:"Запись не найдена"});res.json({ok:true});});


const supportedLanguages = new Set([
  "ar","bg","bn","cs","da","de","el","en","es","et","fa","fi","fr","he","hi","hr","hu",
  "id","it","ja","ko","lt","lv","ms","nl","no","pl","pt","ro","ru","sk","sl","sr","sv",
  "th","tr","uk","ur","vi","zh"
]);
router.patch("/preferences/languages",requireAuth,(req,res)=>{
  const interfaceLanguage=String(req.body.interface||"");
  const audioLanguage=String(req.body.audio||"");
  const subtitleLanguage=String(req.body.subtitles||"");
  if (![interfaceLanguage,audioLanguage,subtitleLanguage].every(x=>supportedLanguages.has(x)))
    return res.status(400).json({error:"Выберите язык из списка поддерживаемых языков"});
  db.prepare("UPDATE users SET interface_language=?,audio_language=?,subtitle_language=? WHERE id=?")
    .run(interfaceLanguage,audioLanguage,subtitleLanguage,req.user.id);
  const updated=db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  res.json({ok:true,user:safeUser(updated),note:"Предпочтения сохранены. Доступность озвучки и субтитров зависит от лицензии конкретного тайтла."});
});

router.get("/admin/users",requireAuth,requireRoot,(req,res)=>{
  const q = String(req.query.q||"").trim().slice(0,100);
  const users = q
    ? db.prepare("SELECT * FROM users WHERE email LIKE ? ORDER BY created_at DESC LIMIT 100").all(`%${q}%`)
    : db.prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT 100").all();
  res.json({users:users.map(safeUser)});
});
router.post("/admin/users/:id/vip",requireAuth,requireRoot,(req,res)=>{
  const id = Number(req.params.id);
  const target = db.prepare("SELECT * FROM users WHERE id=?").get(id);
  if (!target) return res.status(404).json({error:"Пользователь не найден"});
  const permanent = req.body.permanent === true;
  const days = Number(req.body.days);
  if (!permanent && (!Number.isInteger(days) || days < 1 || days > 3650)) return res.status(400).json({error:"Укажите срок VIP от 1 до 3650 дней или permanent:true"});
  const until = permanent ? null : new Date(Date.now()+days*86400000).toISOString();
  db.prepare("UPDATE users SET vip_permanent=?, vip_until=? WHERE id=?").run(permanent?1:0,until,id);
  db.prepare("INSERT INTO admin_audit(actor_user_id,action,target_user_id,details) VALUES(?,?,?,?)")
    .run(req.user.id,"grant_vip",id,JSON.stringify({permanent,days:permanent?null:days}));
  res.json({ok:true,user:safeUser(db.prepare("SELECT * FROM users WHERE id=?").get(id))});
});
router.delete("/admin/users/:id/vip",requireAuth,requireRoot,(req,res)=>{
  const id=Number(req.params.id);
  const target=db.prepare("SELECT id FROM users WHERE id=?").get(id);
  if(!target) return res.status(404).json({error:"Пользователь не найден"});
  db.prepare("UPDATE users SET vip_permanent=0,vip_until=NULL WHERE id=?").run(id);
  db.prepare("INSERT INTO admin_audit(actor_user_id,action,target_user_id) VALUES(?,?,?)").run(req.user.id,"revoke_vip",id);
  res.json({ok:true});
});
router.post("/admin/users/:id/block",requireAuth,requireRoot,(req,res)=>{
  const id=Number(req.params.id);
  if(id===req.user.id) return res.status(400).json({error:"Нельзя заблокировать собственный ROOT-аккаунт"});
  const status=req.body.blocked===true?"blocked":"active";
  const result=db.prepare("UPDATE users SET status=? WHERE id=? AND role!='root'").run(status,id);
  if(!result.changes) return res.status(404).json({error:"Пользователь не найден или действие запрещено"});
  db.prepare("INSERT INTO admin_audit(actor_user_id,action,target_user_id,details) VALUES(?,?,?,?)").run(req.user.id,status==="blocked"?"block_user":"unblock_user",id);
  res.json({ok:true});
});
router.get("/admin/stats",requireAuth,requireRoot,(req,res)=>{
  const users=db.prepare("SELECT COUNT(*) n FROM users").get().n;
  const activeVip=db.prepare("SELECT COUNT(*) n FROM users WHERE vip_permanent=1 OR vip_until>CURRENT_TIMESTAMP").get().n;
  const payments=db.prepare("SELECT COUNT(*) n FROM payment_orders").get().n;
  res.json({users,activeVip,paymentOrders:payments,livePaymentsEnabled:false});
});
module.exports={router,requireAuth,requireRoot};
