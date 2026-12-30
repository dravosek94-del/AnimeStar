require("dotenv").config();
const bcrypt=require("bcryptjs");
const db=require("./db");
(async()=>{
 const email=String(process.env.ROOT_EMAIL||"").trim().toLowerCase();
 const password=String(process.env.ROOT_PASSWORD||"");
 if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Set a valid ROOT_EMAIL in .env");
 if(password.length<16) throw new Error("ROOT_PASSWORD must be at least 16 characters");
 const existing=db.prepare("SELECT id,role FROM users WHERE email=?").get(email);
 if(existing){
   if(existing.role==="root"){console.log("ROOT account already exists; no changes made.");process.exit(0);}
   throw new Error("This email already belongs to a regular user. Choose a different ROOT_EMAIL.");
 }
 const hash=await bcrypt.hash(password,12);
 db.prepare("INSERT INTO users(email,password_hash,role) VALUES(?,?,'root')").run(email,hash);
 console.log("ROOT account created. Sign in with ROOT_EMAIL and ROOT_PASSWORD.");
 process.exit(0);
})().catch(e=>{console.error(e.message);process.exit(1)});
