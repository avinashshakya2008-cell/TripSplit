
const http=require("http"),fs=require("fs"),path=require("path"),crypto=require("crypto");
const jwt=require("./vendor/node_modules/jsonwebtoken");
const SECRET="super-secret-jwt-key-for-local-testing-0123456789", DIST="/home/claude/tripsplit/dist";
const mk=(sub,role)=>jwt.sign({sub,role,aud:"authenticated",exp:Math.floor(Date.now()/1000)+3600},SECRET);
const session=(id)=>{const t=mk(id,"authenticated");return{access_token:t,token_type:"bearer",expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:crypto.randomUUID(),
 user:{id,aud:"authenticated",role:"authenticated",is_anonymous:true,app_metadata:{},user_metadata:{},created_at:new Date().toISOString()}}};
const types={".html":"text/html",".js":"text/javascript",".css":"text/css"};
http.createServer((req,res)=>{
  if(req.url.startsWith("/auth/v1/")){
    let b="";req.on("data",c=>b+=c);req.on("end",()=>{
      res.setHeader("content-type","application/json");
      if(req.url.startsWith("/auth/v1/signup")||req.url.includes("grant_type=refresh_token")) return res.end(JSON.stringify(session(crypto.randomUUID())));
      if(req.url.startsWith("/auth/v1/user")) return res.end(JSON.stringify({id:"x",aud:"authenticated"}));
      res.end("{}");});return;}
  if(req.url.startsWith("/rest/v1/")){
    const p=http.request({host:"localhost",port:3000,path:req.url.slice(8),method:req.method,headers:{...req.headers,host:"localhost:3000"}},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
    p.on("error",e=>{res.statusCode=502;res.end(String(e))});req.pipe(p);return;}
  let f=path.join(DIST,req.url.split("?")[0]==="/"?"index.html":req.url.split("?")[0].replace(/^\//,""));
  if(!fs.existsSync(f)){res.statusCode=404;return res.end("nf")}
  res.setHeader("content-type",types[path.extname(f)]||"text/plain");res.end(fs.readFileSync(f));
}).listen(8080,()=>console.log("up"));
