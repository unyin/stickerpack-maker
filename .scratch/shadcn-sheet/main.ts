// App CSS, real and unmodified, for the TODAY column.
import "../../src/styles.css";
import "../../src/dialog.css";
import "../../src/combobox.css";
import "../../src/editor/editor.css";
import "./sheet.css";

const q = new URLSearchParams(location.search).get("theme");
if (q === "dark" || q === "light") document.documentElement.dataset.theme = q;
if (new URLSearchParams(location.search).get("fix")) document.documentElement.dataset.fix = "1";
