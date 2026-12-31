import { parseNodes } from '../server/nodes.js'
export const uuid = '00000000-0000-4000-8000-000000000001'
export const uris = [
  'ss://YWVzLTI1Ni1nY206c2FtcGxl@ss.example.org:444#Tokyo',
  'trojan://a%40b%23c@sg.example.org:443?sni=example.org&type=ws&path=%2Fws&host=example.org#Singapore',
  'vless://' +
    uuid +
    '@hk.example.org:443?security=tls&sni=example.org&type=grpc&serviceName=myservice#香港',
  'hysteria2://sample@hy.example.org:443/?sni=example.org&obfs=salamander&obfs-password=example#Japan',
  'tuic://' + uuid + ':sample@quic.example.org:443?alpn=h3&sni=example.org#Tokyo',
  'vmess://' +
    Buffer.from(
      JSON.stringify({
        v: '2',
        ps: 'Osaka',
        add: 'vm.example.org',
        port: '443',
        id: uuid,
        aid: '0',
        net: 'tcp',
        tls: 'tls',
        sni: 'example.org',
      })
    ).toString('base64'),
  'vless://' +
    uuid +
    '@reality.example.org:443?security=reality&pbk=Iv1D1tvxQhTwUv19G1Mn9D1bY7D7ZwMps8Zf4F6XcWI&sid=01234567&fp=chrome&sni=example.org&flow=xtls-rprx-vision#Seattle',
]
export const sample = { id: uuid, name: '国际', ...parseNodes(uris.join('\n')) }
export const extra = {
  id: '00000000-0000-4000-8000-000000000002',
  name: '自建',
  ...parseNodes(`
proxies:
- { type: http, name: DC1, server: dc.example.org, port: 443, tls: true, username: test, password: example }
- { type: socks5, name: DC2, server: 192.0.2.10, port: 1080, username: test, password: example }
`),
}
export const profile = {
  name: '测试',
  fallback: '默认',
  groups: [
    { name: '默认', mode: 'select', picks: [{ id: uuid }, { id: extra.id }] },
    { name: '流媒体', mode: 'url-test', include: 'Tokyo,香港', picks: [{ id: uuid }] },
  ],
  rules: [
    'DOMAIN,ads.example.org,REJECT',
    'DOMAIN-SUFFIX,example.org,流媒体',
    'DOMAIN-KEYWORD,lan,DIRECT',
    'IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
    'IP-CIDR6,fc00::/7,DIRECT,no-resolve',
    'DST-PORT,443,默认',
    'SRC-PORT,3000,默认',
    'PROCESS-NAME,example,DIRECT',
    'NETWORK,UDP,流媒体',
  ].join('\n'),
}
