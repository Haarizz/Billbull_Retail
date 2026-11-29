# nginx-forward.awk — used by move-tenant.sh on the OLD server.
# Rewrites only the 443 server block whose server_name is exactly `host` so that it proxies to the
# new server (https://ip, SNI = original host) instead of the local backend port. Every other block
# (other tenants, GymBios, redirects) is printed unchanged. Exits 3 if no block was changed.
# Usage: awk -v host=nest.billbull.app -v port=8081 -v ip=62.72.59.119 -f nginx-forward.awk FILE
function flush() {
    if (blk == "") return
    if (index(blk, "server_name " host ";") && blk ~ /listen[ \t]+443/ && blk !~ /BILLBULL-FORWARDED/) {
        gsub("http://127[.]0[.]0[.]1:" port, "https://" ip, blk)
        sub("server_name " host ";", "server_name " host ";\n    proxy_ssl_server_name on; proxy_ssl_name $host; proxy_set_header Host $host; # BILLBULL-FORWARDED", blk)
        changed++
    }
    printf "%s", blk
    blk = ""
}
{
    line = $0
    if (!inb && line ~ /^[ \t]*server[ \t]*[{]/) inb = 1
    if (inb) blk = blk line "\n"; else print line
    if (inb) {
        o = gsub(/[{]/, "{", line); c = gsub(/[}]/, "}", line)
        depth += o - c
        if (depth == 0) { inb = 0; flush() }
    }
}
END { flush(); if (!changed) exit 3 }
