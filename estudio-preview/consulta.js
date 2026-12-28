const form = document.querySelector('#consulta');
if (form) {
  const service = form.querySelector('select');
  const link = form.querySelector('[data-send]');
  const message = form.querySelector('[data-message]');
  const cityNote = form.querySelector('[data-city-note]');
  const params = new URLSearchParams(location.search);
  const city = form.querySelector('input[value="antofagasta"]');
  for (const option of service.options) if (option.value === params.get('servicio')) service.value = option.value;
  if (params.get('ciudad') === 'antofagasta') city.checked = true;
  const update = () => {
    const north = city.checked;
    const name = service.selectedOptions[0].textContent;
    const visit = north ? 'Quisiera consultar por la próxima jornada en Antofagasta.' : 'Quisiera consultar por atención en Providencia.';
    const interest = service.value === 'orientacion' ? 'Me gustaría que me orientaran para elegir el servicio.' : 'Me interesa ' + name + '.';
    const text = 'Hola, Jacqueline. ' + visit + ' ' + interest + ' ¿Me podrían indicar disponibilidad, valor y cómo funciona el abono? Gracias.';
    const url = new URL(link.getAttribute('href'));
    url.searchParams.set('text', text);
    link.href = url.href;
    message.textContent = text;
    cityNote.textContent = north ? 'Antofagasta · Atención por jornadas. Consulta antes de organizar tu visita.' : 'Providencia · Cerca del Metro Pedro de Valdivia.';
  };
  form.addEventListener('change', update);
  form.addEventListener('submit', event => event.preventDefault());
  update();
  for (const element of form.querySelectorAll('[data-enhance]')) element.hidden = false;
}
