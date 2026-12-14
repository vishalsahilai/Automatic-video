const WebSocket=require('ws');
class CDP {
  constructor(socket){
    this.socket=socket;this.sequence=0;this.pending=new Map();
    socket.on('message',bytes=>{const message=JSON.parse(bytes.toString());const task=this.pending.get(message.id);if(!task)return;this.pending.delete(message.id);clearTimeout(task.timer);message.error?task.reject(new Error(message.error.message)):task.resolve(message.result);});
    socket.on('close',()=>{for(const task of this.pending.values()){clearTimeout(task.timer);task.reject(new Error('CapRocket connection closed'));}this.pending.clear();});
  }
  static async connect(url){
    if(new URL(url).hostname!=='127.0.0.1')throw new Error('CapRocket bridge accepts loopback endpoints only');
    const socket=new WebSocket(url,{handshakeTimeout:10000,maxPayload:64*1024*1024});
    await new Promise((resolve,reject)=>{socket.once('open',resolve);socket.once('error',reject);});return new CDP(socket);
  }
  call(method,params={},timeout=30000){return new Promise((resolve,reject)=>{const id=++this.sequence;const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('CapRocket timed out: '+method));},timeout);this.pending.set(id,{resolve,reject,timer});this.socket.send(JSON.stringify({id,method,params}));});}
  async evaluate(expression,{awaitPromise=true,timeout=30000}={}){
    const result=await this.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise,userGesture:true},timeout);
    if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result?.value;
  }
  close(){this.socket.close();}
}
module.exports=CDP;
