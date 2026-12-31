/- Test-only negative control for the original qualified name. Never used for approval. -/
import Lake.Check.Compare

private def load (path : String) : IO LeanExport.ExportedEnv := do
  IO.FS.withFile path .read fun handle => LeanExport.parseStream (.ofHandle handle)

def main (args : List String) : IO Unit := do
  let left :: right :: primitives := args | throw <| IO.userError "missing fixtures"
  let result := Lake.Check.compareAt (← load left) (← load right)
    #[`separation.identity] #[] (primitives.map String.toName).toArray
  match result with
  | .error msg =>
    unless msg == "Challenge and solution theorem statement do not match: 'separation.identity'" do
      throw <| IO.userError msg
    IO.println "statement_mismatch"
  | .ok _ => throw <| IO.userError "the submitted declaration unexpectedly matched"
