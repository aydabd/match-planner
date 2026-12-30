import "../../../ui/style.css";
import { initPage } from "../../../ui/page.js";
import { createPolicyView } from "../../../ui/policy.js";

if (initPage("about")) createPolicyView();
