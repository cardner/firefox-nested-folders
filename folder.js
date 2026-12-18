const path = new URLSearchParams(location.search).get("path");
if (path) document.title = path;
