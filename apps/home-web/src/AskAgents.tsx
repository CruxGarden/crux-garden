import { useEffect, useRef, useState } from 'react';
import { AccessDenied, localError, localHome } from './LocalHome';

type Agent = {id:string; name:string; remote:boolean};
export type Line = {id:string; name:string; from:string; text:string; at:number; agent?:boolean};
export type Thread = {to:string|string[]; room?:string; messages:Line[]};

function label(agent:Agent) {
  return <><bdi>{agent.name}</bdi> · {agent.remote ? 'Remote' : 'Local'}</>;
}

// Freeze the selection across a batch. Even a previous agent's reply must
// be selected explicitly before it can become input to another agent.
export function AskAgents({token,thread,updated,close,locked}:{
  token:string; thread:Thread; updated:(value:Line[])=>void; close:()=>void; locked:()=>void;
}) {
  const [{messages,to,room}] = useState(thread);
  const [selected,select] = useState<string[]>([]);
  const [agents,list] = useState<Agent[]>();
  const [chosen,choose] = useState<string[]>([]);
  const [pending,review] = useState<(Agent & {requestId:string})[]>();
  const [busy,wait] = useState(false);
  const [error,report] = useState('');
  const active=useRef<AbortController|undefined>(undefined);
  useEffect(()=>()=>active.current?.abort(),[]);
  const lines=messages.filter(m=>selected.includes(m.id));
  const prompt=lines.map(m=>m.text).join('\n\n');
  const allowed=!!prompt.trim() && prompt.length<=2000;
  async function request() {
    if (active.current || !allowed) return;
    const controller=(active.current=new AbortController());
    wait(true);
    report('');
    try {
      if(!pending) {
        const reply=await localHome<{agents:Agent[]}>(token,'people',{op:'agents'},controller.signal);
        if(!controller.signal.aborted) list(reply.agents);
        return;
      }
      const messageIds=lines.map(m=>m.id);
      for(const {id:agent,requestId} of pending) {
        if(controller.signal.aborted) return;
        const reply=await localHome<Thread>(token,'people',
          {op:'ask',to,room,agent,messageIds,requestId,confirm:true},controller.signal);
        if(controller.signal.aborted) return;
        if(JSON.stringify(to)!==JSON.stringify(reply.to) || reply.room!==room || !Array.isArray(reply.messages))
          throw Error('Check the conversation before trying again.');
        updated(reply.messages);
        review(remaining=>remaining?.slice(1));
      }
      close();
    } catch(reason) {
      if(controller.signal.aborted)return;
      if(reason instanceof AccessDenied)return locked();
      report(localError(reason));
    } finally {
      if(!controller.signal.aborted) {
        active.current=undefined;
        wait(false);
      }
    }
  }
  return <div className="ask-agents">
    <fieldset disabled={busy}>
      {pending ? <>
        <legend>Send to</legend>
        {pending.map(agent=><p key={agent.id}>{label(agent)}</p>)}
        {pending.some(agent=>agent.remote)&&<p>Provider charges may apply.</p>}
        <p>Only these messages will be sent. Replies appear in this conversation.</p>
        <div role="group" aria-label="Selected messages" className="companion-turn">{prompt}</div>
        <button className="primary" onClick={request}>Send</button>
      </> : agents ? <>
        <legend>Choose agents</legend>
        {!agents.length && <small>No agents available.</small>}
        {agents.map(agent=><label key={agent.id}>
          <input type="checkbox" checked={chosen.includes(agent.id)} onChange={e=>choose(e.target.checked?[...chosen,agent.id]:chosen.filter(id=>id!==agent.id))}/>
          <span>{label(agent)}</span>
        </label>)}
        {!!agents.length && <button disabled={!chosen.length} onClick={()=>
          review(agents.filter(agent=>chosen.includes(agent.id)).map(agent=>({...agent,requestId:crypto.randomUUID()})))}>Review</button>}
      </> : <>
        <legend>Choose messages</legend>
        <div className="message-selection">
          {messages.map(m=><label key={m.id}>
            <input type="checkbox" checked={selected.includes(m.id)} onChange={e=>select(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id))}/>
            <span><bdi>{m.name}</bdi>{m.agent && ' · Agent'}<br/><bdi>{m.text}</bdi></span>
          </label>)}
        </div>
        <small>{prompt.length} / 2,000 characters</small>
        <button disabled={!allowed} onClick={request}>Choose agents</button>
      </>}
    </fieldset>
    {busy && <p role="status">Working…</p>}
    {error && <p role="alert">{error}</p>}
    <button onClick={close}>{busy?'Stop':'Cancel'}</button>
  </div>;
}
