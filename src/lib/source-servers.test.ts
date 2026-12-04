import {beforeEach,describe,expect,it} from "vitest";
import type {Source} from "./api";
import {ANIME3RB_PROVIDER_ID,playbackServerPreferenceKey,playbackServerIdentity,playbackServersForSources,preferredSourceIndexForServer,preferredSourceOrderForServer,readPreferredPlaybackServer,writePreferredPlaybackServer} from "./source-servers";
const offer=(serverId:string,label:string,res:number|null,path:string,providerId=ANIME3RB_PROVIDER_ID):Source=>({providerId,serverId,serverName:serverId,label,res,premium:false,src:`https://${serverId}/${path}.mp4`});
class MemoryStorage{private values=new Map<string,string>();getItem(key:string){return this.values.get(key)??null;}setItem(key:string,value:string){this.values.set(key,value);}}
describe("playback server identity and selection",()=>{
 const sources=[offer("cdn-a.example","1080p",1080,"one"),offer("cdn-b.example","720p",720,"two"),offer("cdn-b.example","Auto",null,"three"),offer("cdn-c.example","720p",720,"four")];
 it("keeps same-quality offers from different servers distinct",()=>expect(playbackServersForSources(sources).map(({serverId,sourceIndices})=>[serverId,sourceIndices])).toEqual([["cdn-a.example",[0]],["cdn-b.example",[1,2]],["cdn-c.example",[3]]]));
 it("orders the chosen server before quality fallback on other hosts",()=>{expect(preferredSourceOrderForServer(sources,"cdn-b.example",false)).toEqual([1,2,0,3]);expect(preferredSourceIndexForServer(sources,playbackServersForSources(sources)[1],false)).toBe(1);});
 it("supports servers whose offers all have unknown quality",()=>{const unknown=[offer("auto-a.example","Unknown quality",null,"first"),offer("auto-b.example","Unknown quality",null,"second")];expect(playbackServersForSources(unknown)).toHaveLength(2);expect(preferredSourceOrderForServer(unknown,"auto-b.example",false)).toEqual([1,0]);expect(playbackServerIdentity(unknown[1])?.serverId).toBe("auto-b.example");});
 it("keeps provider identities separate when two providers share a host",()=>{const values=[offer("shared.example","720p",720,"a","anime3rb"),offer("shared.example","720p",720,"b","other-provider")];expect(playbackServersForSources(values)).toHaveLength(2);expect(preferredSourceOrderForServer(values,"shared.example",false,"other-provider")).toEqual([1,0]);});
 it("falls back to a validated HTTPS host for legacy offers",()=>{const legacy:Source={label:"720p",res:720,premium:false,src:"https://legacy.example/video.mp4"};expect(playbackServerIdentity(legacy)?.serverId).toBe("legacy.example");expect(playbackServerIdentity({...legacy,src:"http://legacy.example/video.mp4"})).toBeNull();});
});
describe("playback server preference persistence",()=>{
 let storage:MemoryStorage;const content="anime3rb:work";
 beforeEach(()=>{storage=new MemoryStorage();});
 it("persists one server per provider and content across episode URLs",()=>{writePreferredPlaybackServer(ANIME3RB_PROVIDER_ID,content,"CDN-B.EXAMPLE",storage);expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID,content,storage)).toBe("cdn-b.example");expect(readPreferredPlaybackServer("other-provider",content,storage)).toBeNull();expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID,"anime3rb:other",storage)).toBeNull();});
 it("normalizes URL preferences by excluding query strings and fragments",()=>expect(playbackServerPreferenceKey(ANIME3RB_PROVIDER_ID,"https://anime3rb.com/titles/example?a=1#x")).toBe(playbackServerPreferenceKey(ANIME3RB_PROVIDER_ID,"https://anime3rb.com/titles/example")));
 it("does not throw when browser storage is unavailable",()=>{writePreferredPlaybackServer(ANIME3RB_PROVIDER_ID,content,"cdn-a.example",null);expect(readPreferredPlaybackServer(ANIME3RB_PROVIDER_ID,content,null)).toBeNull();});
});
