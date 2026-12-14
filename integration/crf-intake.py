"""Run the verified optional CRF engine in its host-owned temporary directory."""
import json
import sys
from pathlib import Path

sys.path.insert(0, sys.argv[1])
from crf_parser.precheck import precheck_file
from crf_parser.privacy import LABELS, ReviewError, export_review, scan_file

folder = Path.cwd()
request = json.loads((folder / "request.json").read_text(encoding="utf-8"))
source = folder / ("intake" + request["ext"])
check = precheck_file(source)
summary = check["summary"]
result = {"summary": summary, "blocked": bool(summary["red_hits"])}
if not result["blocked"]:
    snapshot = scan_file(source, request["terms"], mode="off")
    if request["action"] == "preview":
        result.update(items=[{k: item[k] for k in ("id", "term", "scope", "category", "default_action")} for item in snapshot["items"]],
                      forms=snapshot["forms"], fields=snapshot["coverage"]["fields"], categories=LABELS)
    else:
        try:
            report = export_review(snapshot, request["review"], folder / "dictionary.xlsx")
            result.update(fields=report["fields"], unmatched=report["unmatched_custom"])
        except ReviewError as error:
            result["error"] = str(error)
(folder / "result.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
