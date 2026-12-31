# Blender nos carros — pipeline e regras

Os três carros dos alpendres (Ferrari Roma, 12Cilindri e Purosangue) são
modelados no Blender e servem a cena Three.js como GLB. Todo o resto da
cena (casas, lotes, piscina, habitantes) continua procedural em TypeScript.

## Ficheiros

| caminho | o quê |
| --- | --- |
| `blender/build_cars.py` | constrói os 3 carros (loft por estações, subsurf, bevel, PBR) e exporta GLB; com `--render` produz renders Cycles de estúdio |
| `blender/car-spec.json` | especificação gerada — **não editar à mão** |
| `scripts/export-blender-spec.ts` | gera o JSON a partir de `src/lib/3d/car.ts` (fonte única) |
| `public/models/ferrari-*.glb` | malhas finais (~0,5 MB cada), servidas em `/models/…` |
| `src/components/three/site/BlenderCars.tsx` | carrega, tinta por parcela e posiciona os GLB |
| `docs/blender/*.png` | evidência visual (Cycles, frente + traseira de cada modelo) |
| `blender/build_textures.py` | gera os conjuntos PBR tileable (albedo/normal/roughness) dos materiais do sítio; render still `docs/blender/materials-studio.png` |
| `public/textures/<material>-*.{jpg,png}` | mapas finais (~20 MB no total), servidos em `/textures/…` e ligados em `materials.ts` |

## Comandos

```bash
npm run blender:cars     # exporta a spec TS e reconstrói os GLB (precisa de bpy ou Blender)
npm run blender:render   # idem + renders de estúdio em docs/blender/
npm run blender:textures # regenera os mapas PBR do sítio (precisa de bpy ou Blender)
```

Com o Blender instalado em vez de `bpy` via pip:
`blender --background --python blender/build_cars.py -- --render`

## Regras que mantêm isto honesto

1. **Uma fonte de dimensões.** Comprimento, largura, altura, distância entre
   eixos, pneus e estações da carroçaria vêm de `src/lib/3d/car.ts` (valores
   publicados pelo fabricante). O Python lê `car-spec.json`; o teste
   `tests/blender-cars.test.ts` falha se houver divergência.
2. **Sem assets de terceiros.** Nada de GLB descarregados, scans ou embeds.
   A geometria nasce no script, a partir das estações. Isto substitui um
   pedido antigo de GLB externos — o desejo de realismo mantém-se, a proveniência muda.
3. **Convenção de eixos.** O construtor trabalha em (x lateral, −y à frente,
   z cima) do Blender; o exportador glTF emite Y-up com o **nariz em +z**,
   exatamente a convenção das parts TS. Origem no solo, ao centro. O teste
   verifica-o (nariz mais estreito que o meio).
4. **Tinta branca no GLB.** O material `carPaint` é exportado branco e a
   cena tinta por índice de parcela (Rosso Corsa / Grigio Titanio / Blu Tour
   de France de `materials.ts`). Um GLB serve as três cores.
5. **Fallback sempre.** `lowQuality` ou falha de carregamento ⇒ carros
   procedurais merged (caminho anterior, intacto). Layout e validação
   (`parts.ts`/`validate.ts`) não mudam: isto é uma troca de renderização.
6. **Aserções no construtor.** Cada modelo falha a construção se a
   carroçaria sair >4 cm da spec em qualquer eixo ou abaixo do solo.

## Limitações declaradas

- É uma aproximação estilística modelada por estações — não é fotogrametria
  nem um scan do carro real. A assinatura de cada modelo está no nariz
  (grelha shark do Roma, visor do 12Cilindri, faixa alta do Purosangue),
  na silhueta e nas tabelas de medidas publicadas.
- O disco escuro atrás dos raios pode ser parcialmente tapado pela
  carroçaria em alguns ângulos (a carroçaria não tem recorte de arco real;
  a roda está embutida como no procedural).
- Custo: ~9 meshes por carro × 18 carros ≈ +160 draw calls face ao merged
  procedural em qualidade alta. Em `lowQuality` mantém-se o caminho merged.
- Píxeis WebGL no browser continuam **por verificar** neste ambiente (sem
  GPU); a prova visual é o render Cycles do Blender mais os testes de
  estrutura/medidas dos GLB.
- As texturas PBR são aproximações procedurais (ruído/voronoi/wave), não
  scans: médias de albedo calibradas por medição (±5% do alvo), normales
  derivadas da altura por Sobel. Os PNG de normal/roughness (~0,5–2 MB cada)
  dominam os ~20 MB do conjunto.

- Os mesmos GLB servem o estacionamento comum do canto SE
  (`CommunalParking.tsx` + `CommunalBlenderCars`): 4 dos 10 lugares
  ocupados, mesma rotação de modelo/pintura e encolhimento uniforme para
  a profundidade de 5 m. Com `lowQuality` ou falha de asset, o court usa
  os carros procedurais merged, como as plots.

## Próximos passos possíveis (fatias seguintes, não feitas)

- Casas por tipologia exportadas da mesma spec TS (bevel/PBR reais) —
  exige rever a correspondência de telhados por tipologia antes de trocar.
- ~~Texturas PBR geradas em Blender (reboco/madeira) para os materiais atuais.~~ **Feito**: 8 conjuntos tileable (plaster, timber, stone, concrete, asphalt, gravel, grass, pooltile) gerados proceduralmente, com médias calibradas às cores planas anteriores e tints derivados para as variantes que partilham mapa.
