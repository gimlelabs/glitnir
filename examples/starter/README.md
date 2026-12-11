# Glitnir starter notebook

The starter is a small Lake project with no package dependencies. It shows
how two disjunctions can be proved by splitting into cases.

1. Follow the [setup guide](../../extension/media/setup.md) to install
   Lean 4.36.0 and the Glitnir Notebooks extension.
2. Clone the repository and build from the starter folder. You can also
   [download the source ZIP](https://github.com/gimlelabs/glitnir/archive/refs/heads/main.zip),
   extract it, and run `lake build` from `examples/starter`.

   ```sh
   git clone --depth 1 https://github.com/gimlelabs/glitnir.git
   cd glitnir/examples/starter
   lake build
   ```

3. Open the starter folder in VS Code and select `Notebook.lean`. Run
   **Glitnir: Set Up Environment → Set Up**. Then choose **Open in Glitnir**
   and click **Check**. In **Explore**, select
   `distribute_cases` and choose **View proof steps**, then **Show proof steps**
   to record the tactics. Switch between **Steps** and **Tree**.

Try **Source → Go to line**, then use the arrow keys to move and Enter to
return to the rendered notebook.
