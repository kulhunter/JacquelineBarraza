'use strict';
(() => {
  const controls = document.getElementById('consultation-controls');
  const link = document.getElementById('consultation-link');
  const service = document.getElementById('consultation-service');
  const note = document.getElementById('city-note');
  const preview = document.getElementById('consultation-message');
  if (!controls || !link || !service || !note || !preview) return;
  const publicContact = new URL(link.href);
  const options = new Map([
    ['microblading', 'microblading'], ['hairstrokes', 'Hair Strokes'], ['latinbrows', 'LatinBrows'],
    ['spa', 'spa y diseño de cejas'], ['ojos', 'delineado de ojos'], ['labios', 'micropigmentación de labios'],
  ]);
  function update() {
    const city = controls.querySelector('input[name="city"]:checked')?.value;
    const antofagasta = city === 'antofagasta';
    const technique = options.get(service.value);
    const topic = technique ? 'Quisiera consultar por ' + technique + '.' : 'Quisiera orientación para elegir un servicio.';
    const place = antofagasta ? '¿Tienen fecha para la próxima jornada en Antofagasta?' : '¿Cómo puedo pedir una evaluación en Providencia?';
    const message = 'Hola, equipo de Jacqueline Barraza. ' + topic + ' ' + place;
    note.textContent = antofagasta ? 'Atención por jornadas. Consulta por la próxima fecha.' : 'Santiago · cerca del metro Pedro de Valdivia.';
    preview.textContent = message;
    const url = new URL(publicContact);
    url.searchParams.set('text', message);
    link.href = url.href;
  }
  controls.addEventListener('change', update);
  window.addEventListener('pageshow', update);
  update();
  controls.hidden = false;
})();
