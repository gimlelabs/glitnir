import Lean
open Lean
unsafe def main (args : List String) : IO UInt32 := do
  let [source, target, dependency] := args
    | throw <| IO.userError "usage: ForgeModule SOURCE TARGET DEPENDENCY"
  let (data, _) ← readModuleData ⟨source⟩
  if dependency == "restate" then
    let name := `PairBase.first
    let constant := ConstantInfo.axiomInfo {
      name, levelParams := [], type := mkConst ``True, isUnsafe := false }
    saveModuleData ⟨target⟩ `PairSubject {
      data with constNames := data.constNames.push name,
                constants := data.constants.push constant }
    return 0
  let imports := match dependency with
    | "flag-all" => data.imports.map fun i => { i with importAll := !i.importAll }
    | "flag-meta" => data.imports.map fun i => { i with isMeta := !i.isMeta }
    | "flag-exported" => data.imports.map fun i => { i with isExported := !i.isExported }
    | "reverse" => data.imports.reverse
    | _ => #[{module := dependency.toName}]
  saveModuleData ⟨target⟩ `PairSubject { data with imports }
  return 0
