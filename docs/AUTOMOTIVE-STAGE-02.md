# HAVEN® Stage 02 — Automotive Paint & PBR Materials

Relatório de implementação. **Âmbito: só materiais dos carros** — pintura
física com clearcoat, micro-texturas de flake, acabamentos PBR de todas as
peças, nos dois caminhos (GLB principal e fallback procedural). Geometria do
Stage 01, posições, iluminação da cena e animações não foram tocados.

## 1. Auditoria (estado pós-Stage 01)

- **GLB (Blender)**: o `carPaint` já exportava `KHR_materials_clearcoat`
  (factor 1,0 / roughness 0,06) com base metálica 0,15 e roughness 0,32 —
  mas **sem UVs** (`POSITION`/`NORMAL` apenas), logo sem qualquer textura.
  Restantes materiais com valores por afinar (vidro sem coat, trim com
  metalness 0,25 de plástico, pneu 0,92, jante 0,32…).
- **Fallback (`materials.ts`)**: `carPaint` era `MeshStandardMaterial`
  (roughness 0,22–0,24, metalness 0,45–0,52, **sem clearcoat**) — caminho
  lowQuality visivelmente mais pobre que o GLB. Raios/cubo/lip em `metal`
  escuro (#2a2c27).
- **Tint GLB (`BlenderCars.tsx`)**: copiava cor + envMapIntensity do paint
  do fallback; o clearcoat vinha do GLB mas ninguém o mantinha em sincronia.

## 2. Implementado

### Pintura física (os dois caminhos, valores iguais)
- Base metallic-flake: metalness 0,25, roughness absoluta 0,30–0,38.
- **Clearcoat 1,0 / clearcoatRoughness 0,05** — camada transparente que
  carrega os reflexos do ambiente; a base dá a profundidade da cor.
- **Micro-texturas** `carpaint-{albedo,roughness,normal}` (512², tileable,
  `blender/build_carpaint.py`): albedo quase-branco (235–255, multiplica a
  cor da parcela sem a alterar), roughness com variação orange-peel/flake,
  normal muito subtil (força 0,06 — a 0,45 a prova Cycles lia como estuque
  e foi corrigido antes de fechar).
- **UVs novas no GLB**: `loft()` gera UV por anel (u ×8 à volta, v ×6 ao
  longo; tiles ~0,78 m) com a **seam de wrap no ponto mais baixo do anel**
  (parte inferior do carro — a única coluna com smear fica escondida);
  roof panel e domes com UVs próprias. Subsurf interpola-as.
- **Semântica do export**: com textura ligada, o exporter Blender põe
  `roughnessFactor=1.0` — por isso o mapa roughness guarda valores absolutos
  (0,30–0,38) e o fallback usa `roughness: 1.0` como multiplicador. Os dois
  caminhos renderizam o mesmo número.

### Acabamentos PBR (Blender → GLB)
| material | antes | Stage 02 |
| --- | --- | --- |
| carPaint | metal .15, rough .32, coat 1/.06 | metal .25, rough (mapa .30–.38), coat 1/.05 + mapas |
| carGlass | metal .72, rough .06 | rough .04, coat .6/.03 |
| tyre | rough .92 | rough .95 |
| rim | rough .32 | rough .26, coat .3/.15 |
| chrome | rough .18 | rough .12 |
| trimBlack | metal .25, rough .58 | metal 0 (plástico), rough .62 |
| lightFront | rough .25, emissive 1.1 | rough .12 (lente), emissive 1.2 |
| lightRear | rough .30 | rough .18 (lente) |
| brakeDisc | rough .45 | rough .38 |
| caliper | rough .50 | rough .42, coat .5/.25 |

### Fallback (`materials.ts` / `car.ts` / `BlenderCars.tsx`)
- `carPaint[3]` → `MeshPhysicalMaterial` (clearcoat 1/.05, metalness .25,
  mapas carpaint repeat 6 — o loft TS já gera UVs).
- `carGlass` e `caliper` → físicos com clearcoat; `brakeDisc` rough .38.
- Raios, cubo e lip do fallback: `metal` → `brakeDisc` (aço claro reaproveitado;
  zero materiais merged novos — **orçamentos do Stage 01 intactos**).
- Tint do GLB copia também clearcoat/clearcoatRoughness do paint do fallback,
  mantendo os dois caminhos em sincronia mesmo se um GLB for reconstruído antigo.

## 3. Resultado medido
- GLB: 1,50–1,52 MB cada (antes 0,61–0,65 MB — as 3 imagens embebidas são
  ~0,8 MB; payload total dos 3 modelos 4,5 MB em vez de 1,9 MB; limite de
  teste <2 MB/modelo mantido). 3 imagens/texturas por ficheiro, `TEXCOORD_0`
  em body e glasshouse.
- Stills Cycles regenerados (studio/rear/side/top × 3): pintura lisa com
  highlight de clearcoat, sem artefactos de textura.
- Limitação declarada (herdada do Stage 01): nos stills de estúdio escuros
  os metais (jantes) refletem o fundo negro e lêem quase pretos; na vista
  traseira o disco de travão lê pálido sob as luzes do estúdio. É o ambiente
  de prova — na cena, os Lightformers levantam os metais. Sem píxeis WebGL
  verificáveis neste ambiente (sem GPU): prova = Cycles + testes de estrutura.

## 4. Validação
- `tests/blender-cars.test.ts`: clearcoatFactor=1, metallic 0,25, pneu
  roughness ≥0,9, jante metalness 1, ≥3 imagens, `TEXCOORD_0` no body.
- `tests/textures-pbr.test.ts`: conjunto `carpaint` presente nos ficheiros;
  paints do fallback são `MeshPhysicalMaterial` com clearcoat 1/.05,
  metalness .25 e mapas (repeat 6, espaços de cor corretos); vidro físico.
- `tests/car-geometry.test.ts`: raios/cubo/lip do fallback em `brakeDisc`.
- Gates completos: `tsc`, `vitest`, lint, `audit:3d`, `build`, `check-product`
  — resultados no relatório da entrega.

## 5. Fora de âmbito
Transmissão física no vidro (a glasshouse é sólida; transparente mostraria
o interior oco), smear/skid marks, sujidade de estrada, HDRI novo
(o ambiente existente chega), e qualquer mudança de geometria/posições.
