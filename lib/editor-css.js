// Highlighting for the editing tools. Lives inside the article's shadow root.
// Everything is inside @media screen, so none of it can ever reach a printout.

// Mouse cursor for the tools that delete on click (Delete, Section, To end): the usual arrow with a
// small red trash can beside it. The hotspot (3,2) is the arrow's tip. White outlines keep it
// visible on dark images as well as on the page.
const TRASH_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">' +
  '<path d="M3 2v16l4.2-3.8 2.7 6.1 2.6-1.2-2.7-6H15z" fill="#000" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/>' +
  '<g fill="#d93025" stroke="#fff" stroke-width="2" stroke-linejoin="round" paint-order="stroke">' +
  '<rect x="19.5" y="13" width="5" height="3" rx="1"/>' +
  '<rect x="15" y="15.5" width="14" height="3" rx="1"/>' +
  '<path d="M16.5 18.5h11l-1 11.5h-9z"/></g>' +
  '<path d="M20.4 21.5v6M24 21.5v6" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>' +
  '</svg>';
export const TRASH_CURSOR = `url("data:image/svg+xml,${encodeURIComponent(TRASH_SVG)}") 3 2, pointer`;

// The picker sets data-pf-tool on #pf-page: "delete" while a delete-on-click tool is active
// (including when a modifier key switches to one), "select" and "mark" for the others, "edit" while typing.
export const EDITOR_CSS = `
@media screen {
  .pf-h-delete { outline: 2px solid #d93025 !important; outline-offset: 1px; background-color: rgba(217,48,37,.13) !important; }
  .pf-h-select { outline: 2px solid #1a73e8 !important; outline-offset: 1px; background-color: rgba(26,115,232,.13) !important; }
  .pf-h-mark   { outline: 2px dashed #8e24aa !important; outline-offset: 1px; background-color: rgba(142,36,170,.10) !important; }
  .pf-sel      { outline: 2px solid #1a73e8 !important; outline-offset: 1px; background-color: rgba(26,115,232,.24) !important; }
  #pf-page[data-pf-tool="delete"], #pf-page[data-pf-tool="delete"] * { cursor: ${TRASH_CURSOR} !important; }
  #pf-page[data-pf-tool="select"], #pf-page[data-pf-tool="select"] *,
  #pf-page[data-pf-tool="mark"], #pf-page[data-pf-tool="mark"] * { cursor: pointer !important; }
  #pf-page[data-pf-tool="edit"] #pf-content { outline: 2px dashed #0f766e; outline-offset: 8px; cursor: text; }
  #pf-page[data-pf-tool="edit"] #pf-content a { cursor: text; }
  [data-pf-span] { box-shadow: inset 5px 0 0 #8e24aa; }
  [data-pf-break="page"] { box-shadow: 0 -4px 0 -1px #d93025; }
  [data-pf-break="column"] { box-shadow: 0 -4px 0 -1px #f29900; }
}
`;
