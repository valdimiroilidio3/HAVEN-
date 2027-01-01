# HAVEN® — auditoria de fotorrealismo e fatia implementada

Documento da auditoria (Fase 1 do megaprompt) e do que foi efectivamente
implementado, sem presumir problemas que o código já resolvia. A regra
mantém-se: nada de fabricar arquitectura, dados comerciais ou medições de
performance que não tenham sido verificados.

## O que a auditoria encontrou (já existia)

| área | estado encontrado |
| --- | --- |
| Engine | Three.js + React Three Fiber + drei; geometria procedural TS a partir das plantas (`house-geometry.ts`, `parts.ts`), carros GLB do Blender com fallback procedural |
| Materiais | PBR Blender (albedo/normal/roughness) em `materials.ts`; vidro dieléctrico com reflexos de environment-map; metais/car paint com `envMapIntensity` |
| Sombras | PCF Soft em todos os canvases, bias/normalBias afinados, cast+receive em tudo o que é sólido |
| Céu | céu físico do drei + nuvens FBM (`site/Clouds.tsx`), estrelas/lua à noite |
| Câmara | voo suave para a casa desde os seus bounds reais (`framing.ts`), tour 360° cancelável por qualquer arrasto |
| Interiores | dollhouse + room view, presets por divisão, mobiliário à escala da planta, electrodomésticos |
| UI comercial | filtros T1–T4/status, painel com ref/tipologia/área/preço/estado, badges textuais |
| Performance | `lowQuality` heurístico (DPR, sombras, nuvens, GLB), fallback sem WebGL, painel de telemetria real |

## Lacunas reais tratadas nesta fatia

1. **Iluminação cinematográfica** — só existiam dia/noite. Agora há cinco
   presets (`site/environment.tsx`): **Morning, Midday, Golden hour, Dusk,
   Night**. Cada um conduz, a partir do mesmo tema: posição/cor/intensidade
   do sol, parâmetros do céu físico (turbidity/rayleigh/Mie), fog, exposição
   ACES (0,98–1,18), luzes ambiente/hemisférica/fill, lightformers do
   environment-map (a chave segue o lado do sol) e a cor das nuvens. Ao
   **dusk** o sol está baixo mas visível e os candeeiros/vidros interiores
   acendem (`isLitTime`); à noite assumem estrelas e lua. O interior
   (`InteriorScene`) segue a mesma paleta (`interiorPaletteFor`).
2. **Câmara de visita** — viewpoints nomeados por casa (Hero, Facade,
   Entrance, Aerial, Context) no painel, calculados dos bounds reais em
   `framing.ts`; o preset voa directo, o tour 360° só arranca com pedido
   explícito (token). Guarda arquitectónica: alvo limitado ao perímetro,
   câmara nunca abaixo de 1,6 m em modo site, `screenSpacePanning={false}`.
   Com `prefers-reduced-motion`, a câmara salta para o enquadramento sem
   voo nem tour automático.
3. **Paisagismo mediterrânico** — nova espécie **cork** (sobreiro de copa
   guarda-chuva larga e baixa) em `TREE_KINDS`, nos canteiros de
   `PLANTING_BEDS` e no blend de copas/tintas. A variante por árvore
   (0|1|2, já atribuída pelo scatter) passa a escalar a copa de forma
   não-uniforme, para vizinhos não repetirem a silhueta. As exclusões de
   lotes/estradas mantêm-se (validator + renderer partilham-nas).
4. **Interiores** — rodapés de nogueira (9 cm) nas faces visíveis das
   paredes e cortinas de linho com varão nas envidraçadas altas; paleta
   interior por preset (sol quente ao golden hour, glow reforçado ao
   dusk/noite). Mobiliário, electrodomésticos e presets por divisão já
   existiam e não foram mexidos.
5. **Estado comercial no 3D** — a etiqueta da casa seleccionada passou a
   incluir a palavra do estado (`H01 · T1 · Available`), para além da cor
   do badge no painel.
6. **Consistência de conteúdo** — a composição aprovada é 13 casas
   (3·3·4·3), mas a homepage contava casas publicadas (11) e a página de
   propriedades anunciava "treze" mostrando onze. Agora as contagens são
   rotuladas: composição = catálogo; cartões/filtros = publicados, com
   nota explícita de que H05/H13 estão retidos no inventário de
   demonstração e de que os contactos exibidos são de demonstração.
   Os avisos de "dados de demonstração" ficam — são honestidade, não
   defeito visual.

## Não feito (deliberado, com razão)

- **AO maps / GI bake**: as sombras reais + SSAO indirecto via
  environment já dão contacto; gerar AO sem UV2 consistente nos merges
  seria inventar custo. A geometria já tem shadow-gaps (base reveal,
  soffits, plinths) que fazem esse trabalho à escala da câmara.
- **HDRI externo / KTX2 / Draco**: o environment procedural por preset é
  coerente com cada luz e não acrescenta bytes; os GLB dos carros têm
  ~0,5 MB e as texturas PBR ~20 MB no total (os PNG de normal/roughness
  dominam) — compressão adicional fica para uma fatia de optimização
  medida, não cosmética.
- **Colisão câmara-parede e visita a pé exterior**: os limites actuais
  (distância mínima, polar máxima, guarda de altura/alvo) impedem entrar
  nas casas a partir do exterior; colisão real por mesh exigiria malhas
  de colisão dedicadas. O room-view interior já limita a órbita à divisão.
- **Sombras de nuvens no solo**: a cúpula é só visual; projectar sombras
  de nuvens exigiria um mapa de sombra adicional animado.
- **Pós-processamento/bloom**: nenhum, de propósito. O ganho veio de luz,
  exposição e materiais; bloom sobre fachadas brancas degradaria a imagem.
