import { ARENA_ORDER, GRID, cellName } from '../shared/data.js';
import { buildArena, rawLayout, SPAWNS } from '../shared/arenas.js';
let bad = false;
for (const id of ARENA_ORDER) {
  const raw = rawLayout(id); const a = buildArena(id, {});
  console.log(`\n== ${id}  objects: ${Object.entries(a.objects.reduce((m,o)=>(m[o.type]=(m[o.type]||0)+1,m),{})).map(([k,v])=>k+':'+v).join(' ')}  hazards:${a.hazardCells.length}`);
  console.log('   ' + 'ABCDEFGHIJKLMNO'); raw.forEach((r,i)=>console.log(String(i+1).padStart(2)+' '+r));
  const walk = (x,y)=> x>=0&&y>=0&&x<GRID&&y<GRID && !'#~'.includes(a.cells[y][x]) && !a.objects.some(o=>o.x===x&&o.y===y&&['barricade','barrel','turret','shrine','core','portal','relic'].includes(o.type));
  for (const side of ['sol','umb']) for (const [c,p] of Object.entries(SPAWNS[side])) if (!walk(p.x,p.y)) { bad = true; console.log('SPAWN BLOCKED', side, c, cellName(p.x,p.y)); }
  const seen = new Set(); const q=[[2,7]]; seen.add('2,7');
  while(q.length){const [x,y]=q.shift(); for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){ if(!dx&&!dy)continue; const nx=x+dx,ny=y+dy,k=nx+','+ny; if(seen.has(k)||!walk(nx,ny))continue; if(dx&&dy&&(!walk(x+dx,y)||!walk(x,y+dy)))continue; seen.add(k); q.push([nx,ny]);}}
  let total=0, unreachable=[]; for(let y=0;y<GRID;y++)for(let x=0;x<GRID;x++) if(walk(x,y)){total++; if(!seen.has(x+','+y)) unreachable.push(cellName(x,y));}
  console.log(`   walkable ${total}, unreachable: ${unreachable.join(',')||'none'}; reaches enemy spawn: ${seen.has('12,7')}`);
  if (unreachable.length || !seen.has('12,7')) bad = true;
  for (const o of a.objects) { let adj=false; for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++) if((dx||dy)&&walk(o.x+dx,o.y+dy)&&seen.has((o.x+dx)+','+(o.y+dy))) adj=true; if(!adj){bad=true;console.log('NO ACCESS', o.id, o.cell);} }
  for (const o of a.objects.filter(o=>o.type==='portal')) if(!o.twin){bad=true;console.log('portal without twin',o.id);}
}
console.log(bad ? '\nPROBLEMS FOUND' : '\nall arenas ok');
