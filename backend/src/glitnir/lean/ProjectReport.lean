/- Appended to the fixed canonical encoders from AxiomReport.lean.
Compiled as a trusted module with toolchain-only imports. The paired reporter
shares dependency DATA only; each own module gets a separately finalized env.
Reporting is a display/cross-check. Independent ProjectReplay remains the proof
authority and starts from an empty kernel environment in a fresh process. -/

/-- The fields of Lean 4.36.0's `ExportedAxiomsState`, the state of the
extension through which `collectAxioms` takes an imported constant's axioms
from its `.olean` instead of walking its value. -/
structure ExportedAxioms where
  importedModuleEntries : Array (Array (Name × Array Name))

instance : Inhabited ExportedAxioms := ⟨⟨#[]⟩⟩

/-- Whether `collectAxioms` walks every constant of `env` itself: the one
extension it would consult instead holds no imported entries, as `importModules`
leaves every extension without `loadExts`. A toolchain that renames or drops the
extension fails this, rather than being trusted silently. -/
unsafe def axiomsAreWalked (env : Environment) : IO Bool := do
  let found := (← persistentEnvExtensionsRef.get).filter fun ext =>
    privateToUserName ext.name == `Lean.exportedAxiomsExt
  let #[ext] := found | return false
  let state : ExportedAxioms := unsafeCast (ext.getState env)
  return state.importedModuleEntries.isEmpty

/-- The theorems other than `name` that `info`'s type and value name directly,
each with its module. Of another module's, the lemmas Lean generates are left
out: internal details (`_proof_1`, `match_1`, `eq_1`, private names) and a
constructor's own lemmas (`injEq`, `sizeOf_spec`). -/
def usedTheorems (env : Environment) (module name : Name) (info : ConstantInfo) :
    Array Json := Id.run do
  let mut found : Array Json := #[]
  for used in info.getUsedConstantsAsSet do
    if used == name then continue
    let some usedInfo := env.find? used | continue
    unless usedInfo.isTheorem do continue
    let some index := env.getModuleIdxFor? used | continue
    let usedModule := env.header.moduleNames[index]!
    if usedModule != module && (used.isInternalDetail || env.isConstructor used.getPrefix) then
      continue
    found := found.push <| Json.mkObj [
      ("name", toJson used.toString), ("module", toJson usedModule.toString)]
  return found

/-- Display one named proposition's head definition, without recursively reducing
other definitions. A single-constructor proposition instead shows the constructor
signature: this describes its fields, not an equivalent unfolded proposition.
The surrounding theorem binders and the applied definition parameters stay bound.
No project extension or executable code is loaded for this display. -/
def statementExpansion (env : Environment) (type : Expr) : MetaM Json := do
  checkSystem "statementExpansion"
  Meta.forallTelescope type fun xs body => do
    let .const name levels := body.getAppFn | return Json.null
    if name == ``True || name == ``False || name == ``Eq || name == ``And ||
        name == ``Or || name == ``Exists || name == ``Iff || name == ``Not || name == ``Ne then
      return Json.null
    let some info := env.find? name | return Json.null
    let (kind, expanded) ← match info with
      | .defnInfo value =>
        pure ("definition", (value.value.instantiateLevelParams value.levelParams levels).beta body.getAppArgs)
      | .inductInfo value =>
        if value.numIndices != 0 then return Json.null
        let [ctor] := value.ctors | return Json.null
        let some ctorInfo := env.find? ctor | return Json.null
        let signature := ctorInfo.type.instantiateLevelParams ctorInfo.levelParams levels
        let applied ← Meta.instantiateForall signature (body.getAppArgs.extract 0 value.numParams)
        pure ("constructor", applied)
      | _ => return Json.null
    let expanded ← Meta.mkForallFVars xs expanded
    let printed := (← Meta.ppExpr expanded).pretty
    checkSystem "statementExpansion"
    let truncated : Bool := printed.length > 4096
    let text := if truncated then (printed.take 4095).toString ++ "…" else printed
    return Json.mkObj [("text", toJson text), ("kind", toJson kind),
      ("truncated", toJson truncated)]

/-- Display work has its own heartbeat/depth bounds and cannot withhold an
otherwise checked claim when pretty-printing or expansion reaches a limit. -/
def boundedStatementExpansion (env : Environment) (type : Expr) : IO Json := do
  try
    let options := ({} : Options).set `maxHeartbeats (200 : Nat) |>.set `maxRecDepth (256 : Nat)
    let (result, _) ← (statementExpansion env type).run'.toIO
      { fileName := "", fileMap := default, options, maxRecDepth := 256, maxHeartbeats := 200000 }
      { env }
    return result
  catch _ =>
    return Json.mkObj [("text", toJson "Statement expansion unavailable."),
      ("kind", toJson "unavailable"), ("truncated", toJson false)]


/-- Describe this environment only; imported summaries and initializers must be disabled. -/
unsafe def reportEnv (module : Name) (env : Environment) : IO Json := do
  let moduleText := module.toString
  if ← isInitializerExecutionEnabled then
    throw <| IO.userError "initializer execution unexpectedly enabled"
  let some index := env.header.moduleNames.idxOf? module | throw <| IO.userError "missing own module"
  unless ← axiomsAreWalked env do
    throw <| IO.userError "imported axiom summaries are loaded; refusing to report axioms"
  let data := env.header.moduleData[index]!
  let names := data.constNames
  let declared : NameSet := names.foldl (·.insert ·) {}
  let constants := (names.zip data.constants).toList.map fun (n, c) => describe n c
  let imports := data.imports.map fun i => Json.mkObj [
    ("module", toJson i.module.toString), ("all", toJson i.importAll),
    ("exported", toJson i.isExported), ("meta", toJson i.isMeta)]
  let mut theorems : Array Json := #[]
  for name in names do
    let some info := env.find? name | continue
    unless info.isTheorem do continue
    let (axioms, _) ← (collectAxioms name : CoreM (Array Name)).toIO
      { fileName := "", fileMap := default } { env }
    let (printed, _) ← (Meta.ppExpr info.type).run'.toIO
      { fileName := "", fileMap := default } { env }
    let expansion ← boundedStatementExpansion env info.type
    theorems := theorems.push <| Json.mkObj [
      ("name", toJson name.toString), ("type", toJson printed.pretty),
      ("statement_expansion", expansion),
      ("canonical", toJson (canonical env declared name info)),
      ("uses", toJson (usedTheorems env module name info)),
      ("axioms", toJson (axioms.map fun n => Json.mkObj [
        ("name", toJson n.toString),
        ("module", toJson ((env.getModuleIdxFor? n).map fun i =>
          env.header.moduleNames[i]!.toString))]))]
  -- The closure as loaded, each module with the `.olean` it was read from; the
  -- checker keys its record of fully replayed imports on these files.
  let modules ← env.header.moduleNames.mapM fun m => do
    return toJson #[m.toString, (← findOLean m).toString]
  return Json.mkObj [
    ("module", toJson moduleText), ("imports", toJson imports),
    ("constants", toJson constants), ("theorems", toJson theorems),
    ("modules", toJson modules)]

/-- Read the own module's private header using the same parts as ProjectReplay.
The header is data only: no project code is elaborated or initialized. -/
unsafe def moduleParts (module : Name) : IO (Array (ModuleData × CompactedRegion)) := do
  let file ← findOLean module
  unless (← file.pathExists) do
    throw <| IO.userError s!"object file '{file}' of module {module} does not exist"
  let main ← readModuleData file
  if !main.1.isModule then
    return #[main]
  let server ← CompactedRegion.read (α := ModuleData)
    (OLeanLevel.server.adjustFileName file) #[main.2]
  let priv ← CompactedRegion.read (α := ModuleData)
    (OLeanLevel.private.adjustFileName file) #[main.2, server.2]
  return #[main, server, priv]



/-- Keep compacted regions mapped until this one-shot process exits. Names may
escape into Lean's global path cache; shared regions must never be freed per env.
Retain region metadata only, never finalized environments or their import maps. -/
def retainParts (parts : Array (ModuleData × CompactedRegion)) : IO Unit := do
  for (_, region) in parts do
    Runtime.forget region

def retainState (state : ImportState) : IO Unit := do
  for (_, mod) in state.moduleNameMap do
    retainParts mod.parts
    retainParts mod.irParts

/-- Extend the unchanged dependency-only state separately for EACH own module.
withImporting restores global flags before any report/axiom walk. No finalized
reference environment or reference-extended import state seeds the candidate. -/
unsafe def reportRoot (module : Name) (base : ImportState) : IO Json := do
  let env ← withImporting do
    let (_, own) ← (importModulesCore (globalLevel := .private) #[{ module }]).run base
    retainState own
    finalizeImport own #[{ module }] {} (trustLevel := 0) (leakEnv := false)
      (loadExts := false) (level := .private)
  reportEnv module env

/-- Each report retains the former standalone stdout budget, including its newline. -/
def reportOutputBytes : Nat := 16 * 1024 * 1024

unsafe def emitReport (module : Name) (base : ImportState) : IO Unit := do
  let text := (← reportRoot module base).compress
  if text.utf8ByteSize + 1 > reportOutputBytes then
    throw <| IO.userError "Project check exceeded its output limit."
  IO.print text

public unsafe def main (args : List String) : IO UInt32 := do
  let ["pair", moduleText, reference, candidate, artifacts] := args
    | throw <| IO.userError "usage: ProjectReport pair MODULE REFERENCE CANDIDATE ARTIFACTS"
  initSearchPath (← findSysroot)
  let trusted ← searchPathRef.get
  let module := moduleText.toName
  searchPathRef.set (⟨reference⟩ :: ⟨artifacts⟩ :: trusted)
  let first ← moduleParts module
  retainParts first
  searchPathRef.set (⟨candidate⟩ :: ⟨artifacts⟩ :: trusted)
  let second ← moduleParts module
  retainParts second
  let some firstData := first.back? | throw <| IO.userError "missing reference module data"
  let some secondData := second.back? | throw <| IO.userError "missing candidate module data"
  let imports := firstData.1.imports
  unless imports == secondData.1.imports do
    throw <| IO.userError "reference/candidate imports differ"
  searchPathRef.set (⟨artifacts⟩ :: trusted)
  let (_, base) ← withImporting <| (importModulesCore (globalLevel := .private) imports).run
  retainState base
  if base.moduleNames.contains module then
    throw <| IO.userError "checked module occurs in the shared dependency base"
  IO.print "{\"reference\":"
  searchPathRef.set (⟨reference⟩ :: ⟨artifacts⟩ :: trusted)
  emitReport module base
  IO.print ",\"candidate\":"
  searchPathRef.set (⟨candidate⟩ :: ⟨artifacts⟩ :: trusted)
  emitReport module base
  IO.println "}"
  return 0
