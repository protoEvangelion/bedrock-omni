# White block selection outline

Own implementation, written from the documented legacy material format. No third-party pack
files are copied or bundled.

## File

- `utils/rp/materials/ui3D.material`

## Mechanism

Bedrock draws the block selection wireframe with the `selection_box` material declared in the
vanilla `materials/ui3D.material`. A resource pack may ship its own `materials/ui3D.material`
with only the fields it wants to change; the remaining fields (vertex shader, geometry shader,
primitive mode, depth func, MSAA) stay vanilla.

Vanilla:

    "selection_box": {
      "+defines": [ "LINE_STRIP" ],
      "primitiveMode": "Line",
      "depthFunc": "LessEqual",
      "vertexShader": "shaders/selection_box.vertex",
      "vrGeometryShader": "shaders/position.geometry",
      "fragmentShader": "shaders/current_color.fragment",
      "vertexFields": [ { "field": "Position" } ],
      "msaaSupport": "Both"
    }

`shaders/current_color.fragment` outputs the engine draw colour, which for the selection box is
black. Overriding `fragmentShader` with the built-in `shaders/flat_white.fragment` (the constant
white shader vanilla uses for `shadows.material` / `ui.material`) makes the wireframe white.
Only the fragment shader name is swapped, so no custom shader source has to compile and the
override is a single 9-line JSON file.

## Thickness

Line width is not part of the legacy material JSON schema (no line-width/geometry field on the
`material` definition: vertexShader, fragmentShader, states, defines, depth bias, primitiveMode,
stencil, samplers only), and the wireframe is rasterized as 1px `Line` primitives. Making the
line physically thicker needs one of:

- a custom geometry shader that expands each segment into a screen-space quad (desktop only,
  "not used on the mobile side" per the material docs, and unverifiable from this repo), or
- a repacked RenderDragon `renderer/materials/BlockSelectionOutline.material.bin`, which is a
  compiled binary and is only loaded from a resource pack by a modified client
  (MaterialBinLoader / BetterRenderDragon), not by the stock game.

So this pack ships the white outline only. The in-game look still depends on the client
setting Settings > Video > Outline Selection being ON, otherwise the game does not draw the
selection wireframe at all.

## Verification

Client-side only, nothing in the server or scripts is involved. Open a world with AAA Utils RP
active (top of the active list) and Outline Selection enabled, look at a block, and confirm the
box is white instead of black.
