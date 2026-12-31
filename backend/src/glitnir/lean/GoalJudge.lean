/- Standalone Init verifier. Comparison reads only exports, never candidate modules. -/
import Lean
import Lake.Check.Compare
import Lake.Check.Axioms
import Lake.Check.Util

open Lean Lake.Check

private def target := `Goal.answer
private def definitionName := `Goal.target

-- This list is tested against the pinned Lake driver at helper build time.
private def primitives : Array Name := #[
  `Nat.add, `Nat.sub, `Nat.mul, `Nat.pow, `Nat.gcd, `Nat.div, `Nat.mod, `Nat.beq,
  `Nat.ble, `Nat.land, `Nat.lor, `Nat.xor, `Nat.shiftLeft, `Nat.shiftRight,
  `String.ofList, `Char.ofNat, `List, `eagerReduce, `Nat, `String, `String.mk,
  `Char, `optParam, `autoParam, `semiOutParam, `outParam]

private def policy (s : String) : IO (Array Name) := do
  match s with
  | "empty" => return #[]
  | "standard" => return #[`Classical.choice, `Quot.sound, `propext]
  | _ => throw <| IO.userError "unsupported policy"

private def loadExport (path : String) : IO LeanExport.ExportedEnv := do
  IO.FS.withFile path .read fun handle => LeanExport.parseStream (.ofHandle handle)

/-- Traverse just the selected declaration, without counting unused export roots. -/
private def reachable (env : LeanExport.ExportedEnv) (root : Name)
    (baseline : Option Environment := none) : Except String (Array String) := do
  let mut seen : Std.HashSet Name := {}
  let mut pending := #[root]
  let mut result := #[]
  while !pending.isEmpty do
    let name := pending.back!
    pending := pending.pop
    if seen.contains name then continue
    seen := seen.insert name
    if let some init := baseline then
      unless name == root || init.contains name do
        throw s!"unsupported auxiliary declaration in target: {name}"
    let some info := env.constMap[name]? | throw "incomplete declaration closure"
    if let .axiomInfo _ := info then result := result.push name.toString
    let refs : StateM (Array Name) Unit := runForUsedConsts info fun n => modify (·.push n)
    pending := (refs.run pending).2
  return result.qsort (· < ·)

private def inspectGoal (env : LeanExport.ExportedEnv) (allowed : Array Name) : IO Unit := do
  let some (.defnInfo d) := env.constMap[definitionName]? |
    throw <| IO.userError "missing target definition"
  let some (.thmInfo th) := env.constMap[target]? |
    throw <| IO.userError "missing target theorem"
  unless d.type == .sort .zero && d.levelParams.isEmpty && th.levelParams.isEmpty &&
      th.type == .const definitionName [] && th.value.isAppOf `sorryAx do
    throw <| IO.userError "unexpected challenge declaration"
  IO.ofExcept <| checkAxioms env #[] #[definitionName] allowed
  -- Never hide the meaning of the target behind generated local declarations.
  initSearchPath (← findSysroot)
  let init ← importModules #[{module := `Init}] {}
  let used ← IO.ofExcept <| reachable env definitionName (some init)
  IO.println <| (Json.mkObj [("expression", toJson (toString d.value)),
    ("target_axioms", toJson used)]).compress

private def compareExports (left right : String) (allowed : Array Name) : IO UInt32 := do
  let challenge ← loadExport left
  let solution ← loadExport right
  match compareAt challenge solution (#[target] ++ allowed) #[] primitives with
  | .error msg =>
    IO.eprintln msg
    return if msg.contains "not found" then 1 else 2
  | .ok _ => pure ()
  match checkAxioms solution #[target] #[] allowed with
  | .error msg =>
    IO.eprintln msg
    return if msg.contains "Illegal axiom" then 3 else 1
  | .ok _ => pure ()
  IO.println (toJson (← IO.ofExcept <| reachable solution target)).compress
  return 0

def main (args : List String) : IO UInt32 := do
  match args with
  | ["parse", file] =>
    initSearchPath (← findSysroot)
    -- Only this parser process loads the trusted Init syntax extensions.
    unsafe enableInitializersExecution
    let env ← importModules #[{module := `Init}] {} (loadExts := true)
    match Parser.runParserCategory env `term (← IO.FS.readFile file) with
    | .error _ => return 4
    | .ok _ => IO.println "term"
  | ["roots", mode] =>
    let allowed ← policy mode
    let builtin := if allowed.contains `Quot.sound then #[`Quot, `Quot.mk, `Quot.lift, `Quot.ind] else #[]
    for name in builtin ++ #[target] ++ allowed ++ primitives do IO.println name
  | ["inspect", mode, file] => inspectGoal (← loadExport file) (← policy mode)
  | ["compare", mode, left, right] => return ← compareExports left right (← policy mode)
  | _ => throw <| IO.userError "invalid goal operation"
  return 0
