import React, { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, TileLayer, Polyline, Marker, Popup, CircleMarker, useMapEvents, useMap } from "react-leaflet";
import L from "leaflet";

// Types
export type NodeId = string;
export interface GraphNode { id: NodeId; lat: number; lng: number; }
export interface GraphEdge { from: NodeId; to: NodeId; weight: number; directed?: boolean; meta?: { highway?: string } }
export interface Graph { nodes: Record<NodeId, GraphNode>; adj: Record<NodeId, GraphEdge[]>; }

// Leaflet icon fix
// @ts-ignore
delete (L.Icon.Default as any).prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
});

// Geo helpers
const R = 6371000;
function haversineMeters(a:{lat:number;lng:number}, b:{lat:number;lng:number}){
  const dLat=((b.lat-a.lat)*Math.PI)/180, dLng=((b.lng-a.lng)*Math.PI)/180;
  const lat1=(a.lat*Math.PI)/180, lat2=(b.lat*Math.PI)/180;
  const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLng/2)**2;
  return 2*R*Math.asin(Math.sqrt(h));
}
const metersPretty=(m:number)=> m<1000?`${m.toFixed(0)} m`:`${(m/1000).toFixed(2)} km`;
const metersToKm=(m:number)=> m/1000;
const kmToEtaMinutes=(km:number,speedKmh:number)=> (km/speedKmh)*60;
const minutesPretty=(min:number)=> `${min.toFixed(1)} min`;

// Toast
function Toast({ text, onClose }: { text: string; onClose: () => void }){
  useEffect(()=>{ const t=setTimeout(onClose,2600); return ()=>clearTimeout(t);},[onClose]);
  return <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[#202124] text-white rounded-full px-4 py-2 shadow-xl text-sm">{text}</div>;
}

// Graph builders
function emptyGraph():Graph{ return { nodes:{}, adj:{} }; }
function ensureNode(g:Graph,id:NodeId,lat:number,lng:number){ if(!g.nodes[id]){ g.nodes[id]={id,lat,lng}; g.adj[id]=[]; } }
function addUndirectedEdge(g:Graph,a:NodeId,b:NodeId, meta:GraphEdge["meta"] = {}){
  const A=g.nodes[a], B=g.nodes[b]; const w=haversineMeters(A,B);
  g.adj[a].push({from:a,to:b,weight:w,directed:false,meta});
  g.adj[b].push({from:b,to:a,weight:w,directed:false,meta});
}
async function buildGraphFromOSMGeoJSON(fc:any):Promise<Graph>{
  const g=emptyGraph(); const features=fc.features||[]; let autoId=0;
  for(const f of features){ if(!f||f.geometry?.type!=="LineString") continue;
    const coords:any = f.geometry.coordinates; const highway=f.properties?.tags?.highway||f.properties?.highway;
    const nodes:NodeId[]=[];
    for(let i=0;i<coords.length;i++){ const [lng,lat]=coords[i]; const nid=(f.properties?.nodes?.[i]?.toString())||`auto_${autoId++}`;
      ensureNode(g,nid,lat,lng); nodes.push(nid);
    }
    for(let i=0;i+1<nodes.length;i++) addUndirectedEdge(g,nodes[i],nodes[i+1],{highway});
  }
  return g;
}

// Shortest path (A*)
function astarShortestPath(graph:Graph,start:NodeId,goal:NodeId){
  const h=(u:NodeId)=>haversineMeters(graph.nodes[u],graph.nodes[goal]);
  const gScore:Record<NodeId,number>={}, fScore:Record<NodeId,number>={}, prev:Record<NodeId,NodeId|null>={};
  const open:[NodeId,number][]=[]; for(const id in graph.nodes){ gScore[id]=Infinity; fScore[id]=Infinity; prev[id]=null; }
  gScore[start]=0; fScore[start]=h(start); open.push([start,fScore[start]]);
  const seen=new Set<NodeId>(); const cmp=(a:[NodeId,number],b:[NodeId,number])=>a[1]-b[1];
  while(open.length){ open.sort(cmp); const [u]=open.shift()!; if(u===goal) break; if(seen.has(u)) continue; seen.add(u);
    for(const e of graph.adj[u]){ const v=e.to; const cand=gScore[u]+e.weight;
      if(cand<gScore[v]){ gScore[v]=cand; fScore[v]=cand+h(v); prev[v]=u; open.push([v,fScore[v]]); }
    }
  }
  if(!isFinite(gScore[goal])) return { path:[], distance: Infinity };
  const path:NodeId[]=[]; for(let cur:NodeId|null=goal; cur; cur=prev[cur]) path.push(cur); path.reverse();
  return { path, distance: gScore[goal] };
}

// Longest path heuristic
interface LongPathOptions{ timeBudgetMs?:number; maxBacktracks?:number; restarts?:number; beamWidth?:number; randomize?:boolean; seed?:number; avoidHighways?:number; scenicBias?:number; }
function rng(seed=1337){ let s=seed>>>0; return ()=> (s=(s*1664525+1013904223)>>>0)/0xffffffff; }
function longestPathHeuristic(graph:Graph,start:NodeId,goal:NodeId,opts:LongPathOptions={}){
  const { timeBudgetMs=1000, maxBacktracks=Infinity, restarts=6, beamWidth=10, randomize=true, seed=42, avoidHighways=0, scenicBias=0 } = opts;
  const deadline=performance.now()+timeBudgetMs; let best:{path:NodeId[];distance:number}={path:[],distance:-Infinity};
  const nodeIds=Object.keys(graph.nodes); const maxOut:Record<NodeId,number>={};
  for(const id of nodeIds){ let m=0; for(const e of graph.adj[id]) m=Math.max(m,e.weight); maxOut[id]=m; }
  const sortedMaxOut=nodeIds.map(id=>maxOut[id]).sort((a,b)=>b-a);
  const upperBound=(currentDist:number,visitedCount:number)=>{ const remaining=Math.max(0,nodeIds.length-visitedCount-1); let add=0; for(let i=0;i<remaining&&i<sortedMaxOut.length;i++) add+=sortedMaxOut[i]; return currentDist+add; };
  const isHighway=(e:GraphEdge)=>["motorway","trunk","primary"].includes(e.meta?.highway||""); const isScenic=(e:GraphEdge)=>["residential","tertiary","secondary","path","cycleway"].includes(e.meta?.highway||"");
  const effectiveWeight=(e:GraphEdge)=>{ let w=e.weight; if(avoidHighways>0&&isHighway(e)) w*=(1+2*avoidHighways); if(scenicBias>0&&isScenic(e)) w*=(1+2*scenicBias); return w; };
  const runDFS=(seedValue:number)=>{ const rnd=rng(seedValue); let backtracks=0; const visited=new Set<NodeId>([start]); const stack:NodeId[]=[start]; const distStack:number[]=[0];
    const dfs=(u:NodeId)=>{ if(performance.now()>deadline) return; if(backtracks>maxBacktracks) return; const curDist=distStack[distStack.length-1]; if(u===goal&&curDist>best.distance) best={path:[...stack],distance:curDist};
      let nbrs=graph.adj[u].filter(e=>!visited.has(e.to)); nbrs.sort((a,b)=>(effectiveWeight(b)-effectiveWeight(a))+(randomize?((rng(seedValue)()-0.5)*0.01):0)); if(nbrs.length>beamWidth) nbrs=nbrs.slice(0,beamWidth);
      for(const e of nbrs){ const wEff=effectiveWeight(e); const ub=upperBound(curDist+wEff,visited.size+1); if(ub<=best.distance) continue; visited.add(e.to); stack.push(e.to); distStack.push(curDist+wEff); dfs(e.to); distStack.pop(); stack.pop(); visited.delete(e.to); backtracks++; if(performance.now()>deadline||backtracks>maxBacktracks) break; }
    }; dfs(start);
  };
  for(let r=0;r<restarts;r++){ runDFS(seed+r*97); if(performance.now()>deadline) break; }
  if(!best.path.length){ let fallback:null|{path:NodeId[];distance:number}=null; for(const e of graph.adj[start].slice(0,12)){ const prefix=[start,e.to]; const vset=new Set<NodeId>(prefix); let d=effectiveWeight(e);
      for(let i=0;i<6;i++){ const u=prefix[prefix.length-1]; const opts=graph.adj[u].filter(ed=>!vset.has(ed.to)).sort((a,b)=>effectiveWeight(b)-effectiveWeight(a)); if(!opts.length) break; const pick=opts[Math.floor(Math.random()*Math.min(3,opts.length))]; prefix.push(pick.to); vset.add(pick.to); d+=effectiveWeight(pick); }
      const tail=astarShortestPath(graph,prefix[prefix.length-1],goal); if(isFinite(tail.distance)){ const merged=prefix.concat(tail.path.slice(1)); const total=d+tail.distance; if(!fallback || total>fallback.distance) fallback={path:merged,distance:total}; }
    } if(fallback) best=fallback;
  }
  return best;
}

// Longest path on a DAG (exact) using topological sort + DP
function buildDirectedAdjacency(graph: Graph): Record<NodeId, GraphEdge[]> {
  const adj: Record<NodeId, GraphEdge[]> = {};
  for (const id in graph.nodes) adj[id] = [];
  for (const u in graph.adj) {
    for (const e of graph.adj[u]) {
      if (e.directed) {
        if (!adj[e.from]) adj[e.from] = [];
        adj[e.from].push(e);
      }
    }
  }
  return adj;
}

function ensureDAGFromUndirected(graph: Graph): Record<NodeId, GraphEdge[]> {
  // Create a DAG by orienting edges to encourage longer paths
  // Sort nodes by a combination of lat/lng to create a consistent ordering
  const nodeIds = Object.keys(graph.nodes);
  const nodeOrder = nodeIds.map(id => ({
    id,
    lat: graph.nodes[id].lat,
    lng: graph.nodes[id].lng,
    score: graph.nodes[id].lat * 1000 + graph.nodes[id].lng // Simple ordering
  })).sort((a, b) => a.score - b.score);
  
  const orderMap = new Map<string, number>();
  nodeOrder.forEach((node, index) => orderMap.set(node.id, index));
  
  const adj: Record<NodeId, GraphEdge[]> = {};
  for (const id in graph.nodes) adj[id] = [];
  
  for (const u in graph.adj) {
    for (const e of graph.adj[u]) {
      if (!e.directed) {
        const fromOrder = orderMap.get(e.from) ?? 0;
        const toOrder = orderMap.get(e.to) ?? 0;
        
        // Only add edge from lower order to higher order (ensures DAG)
        if (fromOrder < toOrder) {
          adj[e.from].push({ from: e.from, to: e.to, weight: e.weight, directed: true, meta: e.meta });
        }
      }
    }
  }
  return adj;
}

function isDAG(adj: Record<NodeId, GraphEdge[]>): boolean {
  const indeg: Record<NodeId, number> = {};
  for (const u in adj) indeg[u] = indeg[u] ?? 0;
  for (const u in adj) for (const e of adj[u]) indeg[e.to] = (indeg[e.to] ?? 0) + 1;
  const q: NodeId[] = Object.keys(indeg).filter(k => (indeg[k] ?? 0) === 0);
  let visited = 0;
  while (q.length) {
    const u = q.shift()!; visited++;
    for (const e of adj[u] ?? []) {
      indeg[e.to] -= 1; if (indeg[e.to] === 0) q.push(e.to);
    }
  }
  return visited === Object.keys(indeg).length;
}

function topologicalOrder(adj: Record<NodeId, GraphEdge[]>): NodeId[] | null {
  const indeg: Record<NodeId, number> = {};
  for (const u in adj) indeg[u] = indeg[u] ?? 0;
  for (const u in adj) for (const e of adj[u]) indeg[e.to] = (indeg[e.to] ?? 0) + 1;
  const q: NodeId[] = Object.keys(indeg).filter(k => (indeg[k] ?? 0) === 0);
  const order: NodeId[] = [];
  while (q.length) {
    const u = q.shift()!; order.push(u);
    for (const e of adj[u] ?? []) { indeg[e.to] -= 1; if (indeg[e.to] === 0) q.push(e.to); }
  }
  if (order.length !== Object.keys(indeg).length) return null;
  return order;
}

function longestPathDAG(graph: Graph, start: NodeId, goal: NodeId): { path: NodeId[]; distance: number } {
  // Prefer existing directed edges; if none or cyclic, derive a DAG orientation from undirected edges
  let adj = buildDirectedAdjacency(graph);
  let usable = Object.values(adj).some(a => a.length > 0) && isDAG(adj);
  if (!usable) {
    adj = ensureDAGFromUndirected(graph);
    usable = isDAG(adj);
  }
  if (!usable) return { path: [], distance: -Infinity };

  const order = topologicalOrder(adj);
  if (!order) return { path: [], distance: -Infinity };

  const dist: Record<NodeId, number> = {};
  const prev: Record<NodeId, NodeId | null> = {};
  for (const u in adj) { dist[u] = -Infinity; prev[u] = null; }
  if (!(start in adj) || !(goal in adj)) return { path: [], distance: -Infinity };
  dist[start] = 0;

  for (const u of order) {
    if (dist[u] === -Infinity) continue;
    for (const e of adj[u] ?? []) {
      const cand = dist[u] + e.weight;
      if (cand > dist[e.to]) { dist[e.to] = cand; prev[e.to] = u; }
    }
  }

  if (dist[goal] === -Infinity) return { path: [], distance: -Infinity };
  const path: NodeId[] = [];
  for (let cur: NodeId | null = goal; cur; cur = prev[cur]) path.push(cur);
  path.reverse();
  return { path, distance: dist[goal] };
}

// Component
export default function App(){
  const [graph,setGraph]=useState<Graph|null>(null);
  const [status,setStatus]=useState<string>(""); const [toast,setToast]=useState<string>(""); 
  const [waypoints,setWaypoints]=useState<NodeId[]>([]); // Support up to 5 waypoints
  const [routesCalculated,setRoutesCalculated]=useState(false); // Track if routes have been calculated
  const [mapType,setMapType]=useState<"map"|"satellite">("map"); // Map view type
  const [mode,setMode]=useState<"google"|"draw">("google"); // Google Maps mode vs Draw mode
  const [searchQuery,setSearchQuery]=useState(""); // Address search query
  const [searchResults,setSearchResults]=useState<any[]>([]); // Search results
  const [selectedRoute,setSelectedRoute]=useState<"shortest"|"longest"|null>(null); // Selected route for visualization
  const [speedKmh,setSpeedKmh]=useState(40); const [budget,setBudget]=useState(1500); const [restarts,setRestarts]=useState(8); const [beam,setBeam]=useState(12); const [avoidHighways,setAvoidHighways]=useState(0); const [scenicBias,setScenicBias]=useState(0);
  const mapCenter=useMemo(():[number,number]=>{ if(graph && Object.keys(graph.nodes).length){ const first=graph.nodes[Object.keys(graph.nodes)[0]]; return [first.lat,first.lng]; } return [49.2827,-123.1207]; },[graph]);
  // Multi-waypoint routing - only calculate when routesCalculated is true
  const multiWaypointRoute = useMemo(() => {
    if (!graph || waypoints.length < 2 || !routesCalculated) return null;
    
    const paths: { path: NodeId[]; distance: number }[] = [];
    let totalDistance = 0;
    
    for (let i = 0; i < waypoints.length - 1; i++) {
      const segment = astarShortestPath(graph, waypoints[i], waypoints[i + 1]);
      if (!isFinite(segment.distance)) return null;
      paths.push(segment);
      totalDistance += segment.distance;
    }
    
    return { paths, totalDistance };
  }, [graph, waypoints, routesCalculated]);

  const multiWaypointLongest = useMemo(() => {
    if (!graph || waypoints.length < 2 || !routesCalculated) return null;
    
    const paths: { path: NodeId[]; distance: number }[] = [];
    let totalDistance = 0;
    
    for (let i = 0; i < waypoints.length - 1; i++) {
      // Prefer exact longest path on a DAG; fallback to heuristic if not available
      let segment = longestPathDAG(graph, waypoints[i], waypoints[i + 1]);
      console.log(`DAG longest path from ${waypoints[i]} to ${waypoints[i + 1]}:`, segment);
      
      if (segment.distance <= 0) {
        segment = longestPathHeuristic(graph, waypoints[i], waypoints[i + 1], { 
          timeBudgetMs: budget, restarts, beamWidth: beam, randomize: true, avoidHighways, scenicBias 
        });
        console.log(`Heuristic longest path from ${waypoints[i]} to ${waypoints[i + 1]}:`, segment);
      }
      if (segment.distance <= 0) return null;
      paths.push(segment);
      totalDistance += segment.distance;
    }
    
    console.log("Final longest route:", { paths, totalDistance });
    return { paths, totalDistance };
  }, [graph, waypoints, routesCalculated, budget, restarts, beam, avoidHighways, scenicBias]);

  // Legacy single-point routing (for backward compatibility)
  const shortest=useMemo(()=>{ if(!graph||waypoints.length!==2) return null; return astarShortestPath(graph,waypoints[0],waypoints[1]); },[graph,waypoints]);
  const longest=useMemo(()=>{ if(!graph||waypoints.length!==2) return null; return longestPathHeuristic(graph,waypoints[0],waypoints[1],{ timeBudgetMs:budget,restarts,beamWidth:beam,randomize:true,avoidHighways,scenicBias }); },[graph,waypoints,budget,restarts,beam,avoidHighways,scenicBias]);
  const spKm=shortest&&isFinite(shortest.distance)?metersToKm(shortest.distance):null; const lpKm=longest&&longest.distance>0?metersToKm(longest.distance):null; const spEta=spKm!=null?kmToEtaMinutes(spKm,speedKmh):null; const lpEta=lpKm!=null?kmToEtaMinutes(lpKm,speedKmh):null; const delta=spEta!=null&&lpEta!=null?lpEta-spEta:null;
  function onPickNode(id:NodeId){ 
    // Google Maps style waypoint selection
    if(waypoints.length === 0) {
      setWaypoints([id]);
      setToast("Start point set");
    } else if(waypoints.length < 5) {
      setWaypoints([...waypoints, id]);
      setToast(`Waypoint ${waypoints.length + 1} set`);
    } else {
      setToast("Maximum 5 waypoints allowed");
    }
  }

  function removeWaypoint(index: number) {
    setWaypoints(waypoints.filter((_, i) => i !== index));
    setRoutesCalculated(false); // Reset routes when waypoints change
    setToast("Waypoint removed");
  }

  function clearWaypoints() {
    // Remove waypoint nodes from the graph
    setGraph(g => {
      if (!g) return g;
      const G: Graph = {
        nodes: {...g.nodes}, 
        adj: Object.fromEntries(Object.entries(g.adj).map(([k,v]) => [k, [...v]]))
      };
      
      // Remove all waypoint nodes
      waypoints.forEach(id => {
        delete G.nodes[id];
        delete G.adj[id];
        // Remove edges pointing to this node
        for (const u in G.adj) {
          G.adj[u] = G.adj[u].filter(e => e.to !== id && e.from !== id);
        }
      });
      
      return G;
    });
    
    setWaypoints([]);
    setRoutesCalculated(false);
    setSelectedRoute(null); // add this line
    setToast("All waypoints cleared");
  }

  // Address search function
  async function searchAddress(query: string) {
    if (!query.trim()) {
      setSearchResults([]);
      return;
    }
    
    try {
      // Using Nominatim (OpenStreetMap geocoding) - free alternative to Google Geocoding
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&limit=5&addressdetails=1`
      );
      const results = await response.json();
      setSearchResults(results);
    } catch (error) {
      console.error("Address search failed:", error);
      setToast("Address search failed");
    }
  }

  function selectAddress(result: any) {
    const id = `address_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const lat = parseFloat(result.lat);
    const lng = parseFloat(result.lon);
    
    // Add the address as a waypoint
    setGraph(g => {
      const G = g ? {
        nodes: {...g.nodes}, 
        adj: Object.fromEntries(Object.entries(g.adj).map(([k,v]) => [k, [...v]]))
      } as Graph : {nodes: {}, adj: {}} as Graph;
      
      G.nodes[id] = {id, lat, lng};
      G.adj[id] = [];
      
      // Connect to existing waypoints
      waypoints.forEach(existingId => {
        if (G.nodes[existingId]) {
          const weight = haversineMeters(G.nodes[existingId], G.nodes[id]);
          G.adj[existingId].push({from: existingId, to: id, weight, directed: false, meta: {highway: "residential"}});
          G.adj[id].push({from: id, to: existingId, weight, directed: false, meta: {highway: "residential"}});
        }
      });
      
      return G;
    });
    
    setWaypoints([...waypoints, id]);
    setRoutesCalculated(false);
    setSearchQuery("");
    setSearchResults([]);
    setToast(`Added: ${result.display_name}`);
  }

  // Load road data around waypoints for proper routing
  async function loadRoadDataAroundWaypoints() {
    if (waypoints.length < 2) return;
    
    try {
      setStatus("Loading road data...");
      
      // Calculate bounding box around all waypoints
      const lats = waypoints.map(id => graph?.nodes[id]?.lat).filter(Boolean);
      const lngs = waypoints.map(id => graph?.nodes[id]?.lng).filter(Boolean);
      
      if (lats.length === 0 || lngs.length === 0) return;
      
      const minLat = Math.min(...lats) - 0.01;
      const maxLat = Math.max(...lats) + 0.01;
      const minLng = Math.min(...lngs) - 0.01;
      const maxLng = Math.max(...lngs) + 0.01;
      
      // Load OSM data for the area
      const response = await fetch(
        `/api/overpass?s=${minLat}&w=${minLng}&n=${maxLat}&e=${maxLng}`
      );
      
      if (!response.ok) {
        setToast("Failed to load road data");
        return;
      }
      
      const osmData = await response.json();
      const roadGraph = await buildGraphFromOSMGeoJSON({
        type: "FeatureCollection",
        features: osmData.elements?.map((el: any) => ({
          type: "Feature",
          geometry: { type: "LineString", coordinates: el.geometry?.map((p: any) => [p.lon, p.lat]) },
          properties: { id: el.id, tags: el.tags }
        })) || []
      });
      
      // Merge with existing graph
      setGraph(g => {
        const merged = g ? {
          nodes: {...g.nodes, ...roadGraph.nodes},
          adj: {...g.adj}
        } as Graph : roadGraph;
        
        // Add road connections
        for (const nodeId in roadGraph.adj) {
          if (!merged.adj[nodeId]) merged.adj[nodeId] = [];
          merged.adj[nodeId].push(...roadGraph.adj[nodeId]);
        }
        
        return merged;
      });
      
      setStatus("");
      setToast("Road data loaded");
    } catch (error) {
      console.error("Failed to load road data:", error);
      setToast("Failed to load road data");
      setStatus("");
    }
  }

  function calculateRoutes() {
    if (waypoints.length < 2) {
      setToast("Need at least 2 waypoints to calculate routes");
      return;
    }
    
    // Load road data first, then calculate routes
    loadRoadDataAroundWaypoints().then(() => {
      // Add a small delay to ensure graph is updated
      setTimeout(() => {
        setRoutesCalculated(true);
        setSelectedRoute("shortest");
        setToast("Routes calculated! Click route names to view different paths.");
        
        // Debug: Log the calculation
        console.log("Calculating routes for waypoints:", waypoints);
        console.log("Graph nodes:", Object.keys(graph?.nodes || {}));
        console.log("Graph adj:", graph?.adj);
        
        // Log route results
        if (multiWaypointRoute) {
          console.log("Shortest route:", multiWaypointRoute);
        }
        if (multiWaypointLongest) {
          console.log("Longest route:", multiWaypointLongest);
        }
      }, 100);
    });
  }
  function MapClicker(){ 
    const map=useMapEvents({ 
      click(e){ 
        // Only allow clicking in draw mode
        if (mode === "draw" && waypoints.length < 5) {
          const id = `waypoint_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
          const lat = e.latlng.lat;
          const lng = e.latlng.lng;
          
          // Add the waypoint node to the graph and connect it to other waypoints
          setGraph(g => {
            const G = g ? {
              nodes: {...g.nodes}, 
              adj: Object.fromEntries(Object.entries(g.adj).map(([k,v]) => [k, [...v]]))
            } as Graph : {nodes: {}, adj: {}} as Graph;
            
            G.nodes[id] = {id, lat, lng};
            G.adj[id] = [];
            
            // Connect this new waypoint to all existing waypoints
            waypoints.forEach(existingId => {
              if (G.nodes[existingId]) {
                const weight = haversineMeters(G.nodes[existingId], G.nodes[id]);
                // Add bidirectional connection
                G.adj[existingId].push({from: existingId, to: id, weight, directed: false, meta: {highway: "residential"}});
                G.adj[id].push({from: id, to: existingId, weight, directed: false, meta: {highway: "residential"}});
              }
            });
            
            return G;
          });
          
          // Add to waypoints and reset routes
          setWaypoints([...waypoints, id]);
          setRoutesCalculated(false); // Reset routes when waypoints change
          setToast(`Waypoint ${waypoints.length + 1} added at (${lat.toFixed(4)}, ${lng.toFixed(4)})`);
        } else if (mode === "draw" && waypoints.length >= 5) {
          setToast("Maximum 5 waypoints allowed");
        }
      } 
    }); 
    return null; 
  }

  function MapCenter() {
    const map = useMap();
    useEffect(() => {
      map.setView(mapCenter, 15);
    }, [map, mapCenter]);
    return null;
  }
  return (<div className="w-full h-screen">
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[1000] w-[min(880px,94vw)] bg-white rounded-full shadow-lg border border-gray-200 px-4 py-2 flex items-center gap-2">
      <div className="w-3 h-3 rounded-full bg-[#1a73e8]"></div>
      {mode === "google" ? (
        <input 
          placeholder="Search for an address..." 
          className="flex-1 outline-none text-sm" 
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            searchAddress(e.target.value);
          }}
        />
      ) : (
        <input placeholder="Draw Mode - Click on map to add waypoints" className="flex-1 outline-none text-sm" disabled />
      )}
      <div className="text-xs text-gray-500">{status || (mode === "google" ? "Google Maps Mode" : "Draw Mode")}</div>
    </div>
    
    {/* Search Results Dropdown */}
    {searchResults.length > 0 && (
      <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[1000] w-[min(880px,94vw)] bg-white rounded-lg shadow-lg border border-gray-200 max-h-60 overflow-y-auto">
        {searchResults.map((result, index) => (
          <button
            key={index}
            onClick={() => selectAddress(result)}
            className="w-full text-left px-4 py-3 hover:bg-gray-50 border-b border-gray-100 last:border-b-0"
          >
            <div className="font-medium text-sm">{result.display_name}</div>
            <div className="text-xs text-gray-500">
              {result.lat}, {result.lon}
            </div>
          </button>
        ))}
      </div>
    )}
    <div className="fixed top-20 left-3 z-[900] w-[360px] bg-white/95 backdrop-blur rounded-2xl shadow-xl border border-gray-200 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Parody Maps</h1>
        <div className="flex gap-1">
          <button 
            onClick={() => setMode("google")}
            className={`px-2 py-1 rounded text-xs transition-colors ${
              mode === "google" ? "bg-blue-500 text-white" : "bg-gray-200 hover:bg-gray-300"
            }`}
          >
            Google
          </button>
          <button 
            onClick={() => setMode("draw")}
            className={`px-2 py-1 rounded text-xs transition-colors ${
              mode === "draw" ? "bg-blue-500 text-white" : "bg-gray-200 hover:bg-gray-300"
            }`}
          >
            Draw
          </button>
        </div>
      </div>
      <p className="text-xs text-gray-600">
        {mode === "google" 
          ? "Search for addresses to add waypoints, then calculate routes!" 
          : "Click anywhere on the map to add waypoints, then calculate routes!"
        }
      </p>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div><div className="text-xs text-gray-600">Speed (km/h)</div><input type="number" min={5} max={130} value={speedKmh} onChange={e=>setSpeedKmh(parseFloat(e.target.value)||1)} className="w-full border rounded-lg px-2 py-1" /></div>
        <div><div className="text-xs text-gray-600">Time budget (ms)</div><input type="number" min={50} max={30000} value={budget} onChange={e=>setBudget(parseInt(e.target.value)||200)} className="w-full border rounded-lg px-2 py-1" /></div>
        <div><div className="text-xs text-gray-600">Restarts</div><input type="number" min={1} max={50} value={restarts} onChange={e=>setRestarts(parseInt(e.target.value)||1)} className="w-full border rounded-lg px-2 py-1" /></div>
        <div><div className="text-xs text-gray-600">Beam width</div><input type="number" min={1} max={80} value={beam} onChange={e=>setBeam(parseInt(e.target.value)||5)} className="w-full border rounded-lg px-2 py-1" /></div>
        <div className="col-span-2"><div className="text-xs text-gray-600">Avoid highways</div><input type="range" min={0} max={1} step={0.05} value={avoidHighways} onChange={e=>setAvoidHighways(parseFloat(e.target.value))} className="w-full" /></div>
        <div className="col-span-2"><div className="text-xs text-gray-600">Maximize scenery</div><input type="range" min={0} max={1} step={0.05} value={scenicBias} onChange={e=>setScenicBias(parseFloat(e.target.value))} className="w-full" /></div>
      </div>
      <div className="text-sm space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-gray-600">Waypoints ({waypoints.length}/5)</span>
          <button onClick={clearWaypoints} className="text-xs text-blue-600 hover:underline">Clear All</button>
        </div>
        {waypoints.map((id, index) => (
          <div key={id} className="flex items-center justify-between bg-gray-50 rounded-lg px-2 py-1">
            <span className="text-xs">
              {index === 0 ? "🏁 Start" : index === waypoints.length - 1 ? "🏁 End" : `📍 Stop ${index}`}
            </span>
            <div className="flex items-center gap-1">
              <span className="font-mono text-xs">{id}</span>
              <button onClick={() => removeWaypoint(index)} className="text-red-500 hover:text-red-700 text-xs">×</button>
            </div>
          </div>
        ))}
        {waypoints.length === 0 && (
          <div className="text-xs text-gray-500 text-center py-2">
            Click anywhere on the map to add waypoints
          </div>
        )}
        {waypoints.length >= 2 && !routesCalculated && (
          <button 
            onClick={calculateRoutes}
            className="w-full px-3 py-2 rounded-xl bg-green-500 text-white hover:bg-green-600 transition-colors"
          >
            🚗 Calculate Routes
          </button>
        )}
        {routesCalculated && (
          <div className="space-y-2">
            <div className="text-xs text-green-600 text-center">
              ✅ Routes calculated!
            </div>
            <button 
              onClick={calculateRoutes}
              className="w-full px-3 py-2 rounded-xl bg-blue-500 text-white hover:bg-blue-600 transition-colors text-sm"
            >
              🔄 Recalculate Routes
            </button>
          </div>
        )}
      </div>
      <div className="rounded-2xl bg-[#f1f3f4] p-3 text-sm">
        {waypoints.length >= 2 && routesCalculated ? (
          <>
            <div className="flex items-center justify-between">
              <button 
                onClick={() => setSelectedRoute(selectedRoute === "shortest" ? null : "shortest")}
                className={`text-left ${selectedRoute === "shortest" ? "text-blue-600 font-semibold" : "hover:text-blue-600"}`}
              >
                Shortest Route
              </button>
              <span className="font-medium">
                {multiWaypointRoute ? `${metersPretty(multiWaypointRoute.totalDistance)} · ${minutesPretty(kmToEtaMinutes(metersToKm(multiWaypointRoute.totalDistance), speedKmh))}` : "No route found"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <button 
                onClick={() => setSelectedRoute(selectedRoute === "longest" ? null : "longest")}
                className={`text-left ${selectedRoute === "longest" ? "text-red-600 font-semibold" : "hover:text-red-600"}`}
              >
                Longest Route (DAG exact + heuristic fallback)
              </button>
              <span className="font-medium">
                {multiWaypointLongest ? `${metersPretty(multiWaypointLongest.totalDistance)} · ${minutesPretty(kmToEtaMinutes(metersToKm(multiWaypointLongest.totalDistance), speedKmh))}` : "No route found"}
              </span>
            </div>
            <div className="flex items-center justify-between text-[#1a73e8] font-semibold mt-1">
              <span>Time wasted</span>
              <span>
                {multiWaypointRoute && multiWaypointLongest ? 
                  `${(kmToEtaMinutes(metersToKm(multiWaypointLongest.totalDistance), speedKmh) - kmToEtaMinutes(metersToKm(multiWaypointRoute.totalDistance), speedKmh)).toFixed(1)} min` : "—"}
              </span>
            </div>
            <div className="text-[11px] text-gray-500 mt-1">
              {waypoints.length} waypoints • Click route names to view paths
            </div>
          </>
        ) : waypoints.length >= 2 ? (
          <div className="text-center text-gray-500">
            Click "Calculate Routes" to see results
          </div>
        ) : (
          <div className="text-center text-gray-500">
            Add at least 2 waypoints to see routes
          </div>
        )}
      </div>
      <button onClick={clearWaypoints} className="w-full px-3 py-2 rounded-xl border border-gray-300">Clear All Waypoints</button>
    </div>
    <div className="fixed top-20 right-4 z-[900] flex flex-col gap-2">
      <button 
        onClick={() => setMapType("map")}
        className={`px-3 py-2 rounded-full shadow border text-xs transition-colors ${
          mapType === "map" ? "bg-blue-500 text-white" : "bg-white hover:bg-gray-50"
        }`}
      >
        Map
      </button>
      <button 
        onClick={() => setMapType("satellite")}
        className={`px-3 py-2 rounded-full shadow border text-xs transition-colors ${
          mapType === "satellite" ? "bg-blue-500 text-white" : "bg-white hover:bg-gray-50"
        }`}
      >
        Satellite
      </button>
    </div>
    <MapContainer style={{height:"100vh", width:"100vw"}}>
      <TileLayer 
        url={mapType === "map" 
          ? "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          : "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        }
      />
      {graph && Object.values(graph.nodes).map(n=> (
        <Marker key={n.id} position={[n.lat,n.lng]} eventHandlers={{ 
          click:()=>onPickNode(n.id)
        }}>
          <Popup>
            <div className="text-sm">
              <div className="font-mono">{n.id}</div>
              <div className="text-xs text-gray-500">({n.lat.toFixed(6)}, {n.lng.toFixed(6)})</div>
              <button className="mt-1 text-xs bg-blue-500 text-white px-2 py-1 rounded hover:bg-blue-600" onClick={()=>onPickNode(n.id)}>
                {waypoints.length === 0 ? "Set Start" : waypoints.length < 5 ? "Add Waypoint" : "Max Waypoints"}
              </button>
            </div>
          </Popup>
        </Marker>
      ))}
      {/* Waypoint markers - only show if waypoints exist and graph has the nodes */}
      {waypoints.length > 0 && waypoints.map((id, index) => {
        if (!graph || !graph.nodes[id]) return null;
        const node = graph.nodes[id];
        const isStart = index === 0;
        const isEnd = index === waypoints.length - 1;
        return (
          <CircleMarker 
            key={`waypoint-${id}-${index}`}
            center={[node.lat, node.lng]} 
            pathOptions={{
              radius: isStart || isEnd ? 10 : 8,
              color: isStart ? "#22c55e" : isEnd ? "#ef4444" : "#3b82f6",
              fillColor: isStart ? "#22c55e" : isEnd ? "#ef4444" : "#3b82f6",
              weight: 2
            }}
          />
        );
      })}
      
      {/* Multi-waypoint routes - only show selected route */}
      {waypoints.length > 0 && graph && selectedRoute === "shortest" && multiWaypointRoute && multiWaypointRoute.paths.map((segment, index) => (
        <Polyline 
          key={`shortest-${index}`}
          positions={segment.path.map(id=>[graph.nodes[id].lat,graph.nodes[id].lng]) as any} 
          pathOptions={{weight: 6, opacity: 0.9, color: "#22c55e"}}
        />
      ))}
      
      {waypoints.length > 0 && graph && selectedRoute === "longest" && multiWaypointLongest && multiWaypointLongest.paths.map((segment, index) => (
        <Polyline 
          key={`longest-${index}`}
          positions={segment.path.map(id=>[graph.nodes[id].lat,graph.nodes[id].lng]) as any} 
          pathOptions={{weight: 6, opacity: 0.9, color: "#ef4444"}}
        />
      ))}
      
      {/* Legacy single-point routes (for backward compatibility) */}
      {graph && shortest && isFinite(shortest.distance) && <Polyline positions={shortest.path.map(id=>[graph.nodes[id].lat,graph.nodes[id].lng]) as any} pathOptions={{weight: 6, opacity: 0.95, color: "#22c55e"}}/>}
      {graph && longest && longest.distance>0 && <Polyline positions={longest.path.map(id=>[graph.nodes[id].lat,graph.nodes[id].lng]) as any} pathOptions={{weight: 6, opacity: 0.5, color: "#ef4444"}}/>}
      {/* One-way arrows for directed edges */}
      {graph && Object.keys(graph.adj).map(u => (
        graph.adj[u].map((e, idx) => {
          if (!e.directed) return null;
          const A = graph!.nodes[e.from]; const B = graph!.nodes[e.to];
          const mid = { lat: (A.lat + B.lat) / 2, lng: (A.lng + B.lng) / 2 };
          const dx = B.lng - A.lng, dy = B.lat - A.lat;
          const scale = 0.00015;
          const left  = { lat: mid.lat + (-dy*scale) + (dx*scale*0.4), lng: mid.lng + (dx*scale) + (dy*scale*0.4) };
          const right = { lat: mid.lat + (-dy*scale) - (dx*scale*0.4), lng: mid.lng + (dx*scale) - (dy*scale*0.4) };
          return (<React.Fragment key={`arrow-${u}-${idx}`}>
            <Polyline positions={[[left.lat,left.lng],[mid.lat,mid.lng]] as any} pathOptions={{weight: 4, opacity: 0.7}} />
            <Polyline positions={[[right.lat,right.lng],[mid.lat,mid.lng]] as any} pathOptions={{weight: 4, opacity: 0.7}} />
          </React.Fragment>);
        })
      ))}
      <MapClicker/>
      <MapCenter/>
    </MapContainer>
    {toast && <Toast text={toast} onClose={()=>setToast("")}/>}
    <div className="fixed bottom-3 left-1/2 -translate-x-1/2 z-[1000] bg-white rounded-2xl shadow-xl border border-gray-200 px-4 py-2 text-sm flex gap-4 items-center">
      <span className="font-medium">Parody mode</span>
      <span className="text-gray-600">
        {waypoints.length === 0 ? "Click anywhere on the map to add waypoints!" : 
         waypoints.length < 2 ? "Add more waypoints to see routes" :
         !routesCalculated ? "Click 'Calculate Routes' when ready" :
         "Shortest vs longest routes calculated"}
      </span>
    </div>
  </div>);
}
