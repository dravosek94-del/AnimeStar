require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const helmet = require("helmet");
const path = require("node:path");
const fs = require("node:fs");
const {router} = require("./routes");

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
  throw new Error("Set SESSION_SECRET to a random value of at least 32 characters in .env");
}
const app=express();
app.disable("x-powered-by");
if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
const dataDir=path.dirname(path.resolve(process.env.DATABASE_FILE || "./data/animestar.sqlite"));
fs.mkdirSync(dataDir, {recursive:true});
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"20kb"}));
app.use(session({
  store:new SQLiteStore({db:"sessions.sqlite",dir:dataDir}),
  secret:process.env.SESSION_SECRET,
  resave:false,saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:7*24*60*60*1000}
}));
app.use("/api",router);
app.post("/api/payments/checkout",(req,res)=>res.status(501).json({
  error:"Оплата ещё не подключена. Сначала нужен договор и merchant credentials от платёжного провайдера.",
  livePaymentsEnabled:false
}));
app.post("/api/payments/webhook",(req,res)=>res.status(501).json({
  error:"Webhook не активирован: подпись и формат уведомлений должны быть настроены по документации банка.",
  livePaymentsEnabled:false
}));
app.get("/api/health",(req,res)=>res.json({ok:true,service:"AnimeStar",livePaymentsEnabled:false}));
app.use(express.static(path.resolve("./public")));
app.get("*",(req,res)=>res.sendFile(path.resolve("./public/index.html")));
const port=Number(process.env.PORT||3000);
app.listen(port,()=>console.log(`AnimeStar running on http://localhost:${port}`));
