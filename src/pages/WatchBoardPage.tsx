import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import * as Y from 'yjs'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'
import { Awareness, applyAwarenessUpdate } from 'y-protocols/awareness'
import { createBoardDoc, type BoardDoc } from '@/collab/doc'
import { CanvasContextProvider } from '@/canvas/CanvasContext'
import { Canvas } from '@/canvas/Canvas'
import { PresenceBadges } from '@/components/PresenceBadges'
import { useAuthStore } from '@/store/auth'
import { useViewportStore } from '@/store/viewport'
import { readNodes } from '@/canvas/ops'
import { getNodeBox } from '@/canvas/geometry'
import { useT } from '@/i18n'

// Deliberately NOT WebsocketProvider: viewers must never emit SyncStep2,
// document updates or local awareness, including during reconnect.
export function WatchBoardPage() {
 const {boardId}=useParams()
 const token=useAuthStore(s=>s.token)
 const t=useT()
 const [doc,setDoc]=useState<BoardDoc|null>(null)
 const [awareness,setAwareness]=useState<Awareness|null>(null)
 const [status,setStatus]=useState<'connecting'|'connected'|'denied'>('connecting')
 useEffect(()=>{
  if(!boardId || !token){setStatus('denied');return}
  const next=createBoardDoc(), presence=new Awareness(next.ydoc)
  presence.setLocalState(null)
  setDoc(next);setAwareness(presence)
  let stopped=false, ws:WebSocket|undefined, retry:ReturnType<typeof setTimeout>|undefined
  const connect=async()=>{
   setStatus('connecting')
   try {
    const response=await fetch(`/api/v1/boards/${encodeURIComponent(boardId)}/live-access`,{headers:{Authorization:`Bearer ${token}`}})
    if(!response.ok){if(!stopped)setStatus('denied');return}
    if(stopped)return
    const configured=import.meta.env.VITE_LIVE_WS_URL as string|undefined
    const base=configured ?? `${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws/live/boards`
    ws=new WebSocket(`${base}/${encodeURIComponent(boardId)}?token=${encodeURIComponent(token)}`)
    ws.binaryType='arraybuffer'
    ws.onopen=()=>{
     const message=encoding.createEncoder();encoding.writeVarUint(message,0);encoding.writeVarUint(message,0)
     encoding.writeVarUint8Array(message,Y.encodeStateVector(next.ydoc));ws?.send(encoding.toUint8Array(message))
     const query=encoding.createEncoder();encoding.writeVarUint(query,3);ws?.send(encoding.toUint8Array(query))
    }
    ws.onmessage=event=>{
     try{
      const message=decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer))
      while(decoding.hasContent(message)){
       const type=decoding.readVarUint(message)
       if(type===0){
        const subtype=decoding.readVarUint(message), update=decoding.readVarUint8Array(message)
        if(subtype===1 || subtype===2){Y.applyUpdate(next.ydoc,update,'live');setStatus('connected')}
       }else if(type===1){applyAwarenessUpdate(presence,decoding.readVarUint8Array(message),'live')}
       else break
      }
     }catch{ws?.close()}
    }
    ws.onclose=event=>{
     if(stopped)return
     if(event.code===1008){setStatus('denied');return}
     setStatus('connecting');retry=setTimeout(()=>void connect(),2000)
    }
   }catch{if(!stopped)retry=setTimeout(()=>void connect(),2000)}
  }
  void connect()
  return ()=>{stopped=true;clearTimeout(retry);ws?.close();presence.destroy();next.ydoc.destroy()}
 },[boardId,token])
 const fit=()=>{
  if(!doc)return
  const nodes=readNodes(doc)
  if(!nodes.length)return
  const boxes=nodes.map(node=>{const size=getNodeBox(node);return {x:node.x+size.xOffset,y:node.y,width:size.width,height:size.height}})
  const left=Math.min(...boxes.map(b=>b.x)),top=Math.min(...boxes.map(b=>b.y))
  const right=Math.max(...boxes.map(b=>b.x+b.width)),bottom=Math.max(...boxes.map(b=>b.y+b.height))
  const viewport=useViewportStore.getState()
  const scale=Math.max(0.25,Math.min(1,(viewport.canvasWidth-80)/(right-left),(viewport.canvasHeight-80)/(bottom-top)))
  viewport.setScale(scale);viewport.setPosition(viewport.canvasWidth/2-(left+right)/2*scale,viewport.canvasHeight/2-(top+bottom)/2*scale)
 }
 const context=useMemo(()=>({doc,awareness,undoManager:null}),[doc,awareness])
 return <CanvasContextProvider value={context}>
  <div style={{height:'100%',display:'flex',flexDirection:'column'}}>
   <header style={{padding:12,display:'flex',gap:16}}><strong>{t('live.title')}</strong><span role="status">{t(`live.${status}`)}</span><PresenceBadges awareness={awareness}/><button type="button" onClick={fit}>{t('live.fit')}</button></header>
   <div style={{flex:1,minHeight:0,position:'relative'}}>{status!=='denied' && <Canvas boardId={boardId??'watch'} doc={doc} readOnly/>}</div>
  </div>
 </CanvasContextProvider>
}
