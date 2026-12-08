import { NextResponse, type NextRequest } from 'next/server';

/**
 * CORS para la referencia de la API (Swagger "Try it out").
 *
 * La página `docs/referencia_api.html` se abre como archivo local o desde otro
 * dominio, y el navegador bloquea sus llamadas si la API no las permite. La app
 * Android, curl y Postman no usan CORS: esto no cambia nada para ellos.
 *
 * Origen `*` sin credenciales: la API no usa cookies; toda llamada necesita la
 * API key o el token en un encabezado, que el navegador no agrega solo. Las
 * respuestas de error y de éxito no cambian; solo se suman los encabezados.
 */
const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, X-Hub-Api-Key, Authorization, X-Installation-Id, X-App-Version',
  'Access-Control-Max-Age': '600',
};

const WITHOUT_CREDENTIAL = ['/api/v1/mobile/login', '/api/v1/mobile/activate'];

function isWithoutCredential(pathname: string): boolean {
  // Decodificada, en minúsculas, sin barras repetidas ni barra final: una
  // variante de la ruta (por ejemplo %6Dobile) no esquiva la exclusión.
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Codificación inválida: se compara la ruta tal como llegó.
  }
  const path = decoded.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return WITHOUT_CREDENTIAL.some((p) => path === p || path.startsWith(p + '/'));
}

export function middleware(request: NextRequest) {
  // Login y activación no piden credencial: con CORS abierto, cualquier sitio
  // podría usar los navegadores de sus visitantes para probar códigos desde
  // muchas IPs y leer la respuesta. Quedan sin CORS; se prueban con Postman o
  // curl, que no lo necesitan.
  if (isWithoutCredential(request.nextUrl.pathname)) {
    return NextResponse.next();
  }
  // Consulta previa del navegador (preflight): se responde acá, sin tocar la ruta.
  if (request.method === 'OPTIONS') {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
  }
  const response = NextResponse.next();
  for (const [name, value] of Object.entries(CORS_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

export const config = {
  // Solo pedidos con Origin (navegadores, incluido el preflight): la app, curl y
  // Postman no lo mandan, así la ingesta de los teléfonos no pasa por acá.
  matcher: [{ source: '/api/v1/:path*', has: [{ type: 'header', key: 'origin' }] }],
};
