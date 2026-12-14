import { onPreviewChange } from "../../../../packages/sdk/src/preview.ts"

// On pages that the server draws. The page loads again after each save.
onPreviewChange(document.body.dataset.cms!)
