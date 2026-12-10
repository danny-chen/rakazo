#!/usr/bin/env bash
# Issue the certificates Jane's TLS proxies serve.
#
# Run on Jane. The CA and server keys stay on that host under /etc/ai-workforce-poc/tls
# at 0600; nothing here writes a key into this repository. Re-running with an existing
# CA leaves it alone so the browser trust you already installed keeps working.
#
#   sudo ./deploy/jane/make-certs.sh
#
# One server certificate covers both proxies because a certificate is not bound to a
# port: the SAN lists the address and names both services are reached by.
set -euo pipefail

DIR=${CERT_DIR:-/etc/ai-workforce-poc/tls}
IP=${CERT_IP:-192.168.100.62}
DAYS_CA=${CERT_DAYS_CA:-1095}
DAYS_SERVER=${CERT_DAYS_SERVER:-825}

install -d -m 700 -o root -g root "$DIR"
cd "$DIR"

if [ ! -f ca.key ]; then
  openssl genrsa -out ca.key 4096
  openssl req -x509 -new -nodes -key ca.key -sha256 -days "$DAYS_CA" \
    -subj "/CN=AI Workforce Local CA/O=AI Digital Workforce POC" -out ca.crt
  echo "created the CA (valid $DAYS_CA days)"
else
  echo "CA already present; leaving it alone so installed browser trust keeps working"
fi

cat > ext.cnf <<CNF
subjectAltName = IP:$IP, IP:127.0.0.1, DNS:localhost, DNS:rd02, DNS:ai-workforce.local
extendedKeyUsage = serverAuth, clientAuth
keyUsage = digitalSignature, keyEncipherment
basicConstraints = CA:FALSE
CNF

if [ ! -f server.key ]; then
  openssl genrsa -out server.key 2048
  openssl req -new -key server.key -subj "/CN=$IP" -out server.csr
  openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
    -days "$DAYS_SERVER" -sha256 -extfile ext.cnf -out server.crt
  rm -f server.csr
  echo "issued the server certificate (valid $DAYS_SERVER days)"
else
  echo "server certificate already present"
fi

cat server.crt ca.crt > fullchain.crt
chmod 600 ca.key server.key
chmod 644 ca.crt server.crt fullchain.crt ext.cnf

openssl x509 -in server.crt -noout -subject -issuer -dates
openssl x509 -in server.crt -noout -ext subjectAltName | tail -2
echo
echo "give this to a workstation to silence the browser warning:"
echo "  $DIR/ca.crt"
