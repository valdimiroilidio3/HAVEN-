# HAVEN® Stage 01 — Automotive Geometry & Silhouette Master Upgrade

Relatório de auditoria e implementação. **Âmbito cumprido: apenas geometria,
proporções, silhueta e detalhes estruturais.** Pintura/PBR automóvel,
iluminação e animações cinematográficas ficam para o Stage 02 (aguarda
aprovação). Nenhuma posição aprovada foi alterada — a auditoria não encontrou
erro demonstrável de colocação (ver §5).

## 1. O que existia (auditoria ao estado anterior)

Método de criação: **procedural em Blender** (`blender/build_cars.py`), sem
assets externos — loft de estações a partir da spec TS
(`src/lib/3d/car.ts` → `blender/car-spec.json`), Subdivision Surface ×2
cozida no export. Fallback procedural em TS (`carParts`) para `lowQuality` ou
falha de GLB. Ou seja: não havia GLB genérico de terceiros para substituir —
a fidelidade tinha de vir do próprio construtor.

Medido nos GLB anteriores:

| | Roma | 12Cilindri | Purosangue |
| --- | --- | --- | --- |
| Triângulos | 27 692 | 27 364 | 28 548 |
| Meshes | 8 | 8 | 8 |
| Tamanho | 515 KB | 536 KB | 521 KB |

Diagnóstico geométrico (stills Cycles anteriores + leitura do construtor):

- **Corpo**: o anel de secção tinha 13 pontos (coroa → flanco → base) — um
  único flanco plano entre a coroa e o fundo. Nos stills laterais o carro lê
  como uma laje com a linha de cintura marcada apenas pelo reflexo.
- **Rodas**: pneu = toro liso (48×16), sem perfil de ombro nem sulcos;
  jante = disco plano + cubo + 5 raios em caixa paralela sem bisel,
  com um disco preto atrás a fingir profundidade. **Sem disco de travão,
  sem pinça.** A roda lia como um disco escuro qualquer de perto.
- **Detalhes em falta**: puxadores (0), limpas-vidros (0), vidro dos
  espelhos (0), aletas do difusor (0), miolo dos escapes (0). Espelhos,
  grelhas, assinaturas óticas e escapes existiam como caixas/cilindros
  biselados — estrutura presente, acabamento pobre.
- **12Cilindri**: os `bonnetDomes: true` da spec estavam por extrudir no
  Blender (só existiam como flag) — a identidade do modelo dependia só do visor.
- **Normais/posições**: winding correto (testes de volume assinado), contacto
  com o solo a y=0, dimensões publicadas dentro de ±4 cm, rodas na
  distância entre eixos publicada. Nada a corrigir aqui.

## 2. O que foi implementado

### 2.1 Pneus e rodas (`build_wheel` + helpers novos)

- **`tyre_mesh`**: pneu por revolução de perfil — talão aberto (fechado pelo
  núcleo da jante), parede lateral, ombro arredondado, banda coroada com
  **três sulcos circunferenciais em geometria** (profundidade ~2% do raio).
  48 segmentos × 12 pontos de perfil = 1 152 triângulos/pneu (menos que o
  toro anterior: 1 536).
- **Lip ring** toroidal no bordo exterior da jante.
- **5 raios trapezoidais cónicos** (`tapered_spoke`): largos na raiz
  (0,205·r) e estreitos na ponta (0,14·r), espessura 28 mm — em vez das
  caixas paralelas de 20 mm.
- **Disco de travão** em aço (0,615·r, 20 mm) recuado 62 mm atrás da face do
  pneu, e **pinça pintada** (vermelha) no quadrante traseiro-superior,
  visível entre os raios. Materiais novos `brakeDisc` e `caliper` (o
  aperfeiçoamento de acabamento é Stage 02; aqui servem para a geometria ler).
- Cubo recuado e tampa central escura. Ordem exterior→interior garantida por
  teste: pneu ⊃ lip/raios/cubo > travão/pinça.

Arco de roda: tubo do trim aumentado (24 mm pintado, 34 mm cladding no
Purosangue).

### 2.2 Carroçaria

- **`body_ring` refeito (17 pontos)**: coroa → **linha de ombro** →
  flanco superior → **quebra (“swale”) nas portas** → flanco inferior →
  **soleira recuada**. O flanco passa de uma superfície a três, com a
  largura máxima dentro da figura publicada (+0,4% de inflação mantida).
- **Saias laterais** entre eixos: lâmina de pintura nos coupés, cladding
  preto no Purosangue (emparelhado com o trim dos arcos).
- **Linhas de fecho do capô**: tiras escuras de 14 mm segmentadas em 4
  troços que seguem a inclinação do capô (não flutuam sobre ele).
  Nota honesta: nos stills lêem-se sobretudo em vista elevada/próxima —
  a distância da cena são um reforço subtil, não um grafismo.
- **Domes do capô (12Cilindri)**: elipsoides largos (38 cm), curtos e baixos
  (20 mm), afundados no capô e inclinados com ele — elevações de potência,
  não fendas. (Uma primeira versão longa/estreita lia como duas fendas nos
  stills e foi corrigida antes de fechar.)

### 2.3 Detalhes estruturais novos

- **Puxadores** horizontais sob a linha de cintura (1 por lado nos coupés,
  2 no Purosangue).
- **Vidro dos espelhos** na face traseira das cabeças de espelho.
- **Limpas-vidros** estacionados na base do para-brisas, seguindo a
  superfície do corpo.
- **Aletas do difusor** (4) sob o para-choques traseiro.
- **Miolos escuros dos escapes**, recuados dentro das ponteiras cromadas.

### 2.4 Fallback procedural (`src/lib/3d/car.ts`)

Paridade estrutural com os GLB, dentro do vocabulário de primitivos
existente: pneu cilíndrico de 28 segmentos, disco de travão (`brakeDisc`),
pinça (`caliper`), lip toroidal, raios mais largos, tampa central,
puxadores, vidro de espelho, limpas-vidros, saia pintada, aletas e miolos.
Materiais novos `brakeDisc`/`caliper` em `parts.ts` + `materials.ts`
(os resolvers com `default: materials[key]` passam a servi-los sem
mudanças em cada switch).

## 3. Resultado medido

| | Roma | 12Cilindri | Purosangue |
| --- | --- | --- | --- |
| Triângulos | 32 780 | 33 604 | 33 852 |
| Meshes | 11 | 11 | 11 |
| Materiais | 12 | 12 | 12 |
| Tamanho | 629 KB | 642 KB | 646 KB |

Bounds finais (assert do construtor + teste): largura/altura/comprimento
publicados mantidos (ex.: Roma 4,691 × 2,184 com espelhos × 1,300 m;
zmin = 0,001 m — contacto com o solo sem enterrar). Os bounds totais são
**idênticos** aos GLB anteriores ao nível do centímetro (2,184 m é a largura
com espelhos, como antes); o upgrade é de superfície e detalhe, não de caixa.

## 4. QC visual

Novos stills Cycles em `docs/blender/<modelo>-{studio,rear,side,top}.png`
(studio: 3/4 frontal; rear: 3/4 traseira; side: perfil puro; top: elevada/CC).

- **Studio**: silhueta dos três modelos coerente; pinça vermelha visível
  atrás dos raios da roda dianteira; puxador e saia legíveis no flanco.
- **Perfil**: linha de ombro e quebra de porta criam as três superfícies do
  flanco; saias contínuas entre arcos; contacto pneu/solo limpo, sem flutuar
  nem intersectar o arco.
- **Elevada**: linhas de fecho do capô e domes do 12Cilindri legíveis sem
  artefactos.
- Limitação declarada: nos stills de estúdio escuros os metais das jantes
  (metalness 1,0) refletem o ambiente negro e lêem quase pretos — é
  comportamento do material/ambiente de prova, não da geometria (os raios,
  o lip e o disco distinguem-se). Na cena, o ambiente com Lightformers
  levanta os metais. Acabamento de materiais é Stage 02.

## 5. Escala e colocação

Não auditados como erro: nenhuma posição foi alterada.

- Dimensões e distância entre eixos continuam as publicadas (spec TS é a
  fonte única; `tests/blender-cars.test.ts` falha se o JSON divergir).
- Placement nos alpendres e no estacionamento comum inalterado
  (`BlenderCars.tsx` não foi tocado): encolhimento uniforme para baías de
  5 m continua igual; a largura total com espelhos não mudou ao centímetro.
- Contacto pneu/solo: `zmin` ≈ 0,001 m nos três GLB; teste TS exige
  `minY` das rodas ≈ 0 e nenhuma peça abaixo do solo.

## 6. Validação executada

- `blender/build_cars.py` (bpy 4.2 headless): builds dos 3 modelos com
  asserts de bounds; nenhum modelo abaixo do solo.
- Renders Cycles 960×540 dos 3 modelos × 4 vistas
  (`docs/blender/<modelo>-{studio,rear,side,top}.png`), inspecionados
  visualmente (incl. crop ampliado da roda do 12Cilindri).
- `tests/car-geometry.test.ts` — hardware de roda nas 4 rodas de cada
  modelo (travão, pinça, lip, tampa, 5 raios), puxadores/limpas-vidros/
  vidro de espelho/saia/aletas/miolos, ordenação exterior→interior com
  travão e pinça atrás dos raios, dimensões publicadas e contacto com o solo.
- `tests/blender-cars.test.ts` — meshes/materiais `brakeDisc`+`caliper`
  nos GLB e orçamento de triângulos (30–45 mil/carro).
- `tests/scene-validation.test.ts` — tetos do caminho *fallback* merged
  atualizados com justificação (triângulos 6 000→8 000; materiais merged
  14→16 por parcela): o hardware Stage 01 são +2 materiais apenas nesse
  caminho; o GLB principal não é orçado por estes testes.
- Gates completos do repo: `tsc`, `vitest`, ESLint nos ficheiros tocados,
  `audit:3d`, `build` e smoke HTTP (`check-product`) — resultados no
  relatório da entrega.

## 7. Fora de âmbito (Stage 02, aguarda aprovação)

- Pintura automóvel e PBR (clearcoat, flake, acabamento de jantes/pneus,
  vidro físico) — Stage 02: Automotive Paint & PBR Materials.
- Iluminação, câmara e animações cinematográficas.
- Recortes de arco de roda reais (a carroçaria continua sem abertura;
  as rodas estão embutidas sob o flanco como no procedural) e cavidade de
  roda interior — ganhos pequenos à distância da cena face ao custo.
- Qualquer GLB externo: desnecessário — o construtor procedural atingiu a
  fidelidade geométrica pedida mantendo a proveniência limpa (regra 2 de
  `docs/BLENDER.md`).
