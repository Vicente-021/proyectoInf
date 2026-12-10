# Resultados de validación con usuarios — SVDM MVP

Generado por `npm run validate:analyze` a partir de `docs/validacion/registro.csv`.

## Estado

**Cierre parcial.** Hay **3/5** registros completos. El estudio se cierra con 3 sesiones; P4 y P5 no se realizaron y se declaran como limitación.

## Registro por participante

| Participante | Perfil | T1 | Tiempo | Ayuda | Errores | T2 | T3 | Facilidad | Confianza |
|---|---|---|---|---|---|---|---|---|---|
| P1 | Usuario operativo | Sí | 120 s | 1 | 2 | Sí | Sí | 5 | 6 |
| P2 | analista | Sí | 70 s | 0 | 1 | Sí | Sí | 7 | 7 |
| P3 | aprobador | Sí | 64 s | 0 | 0 | Sí | Sí | 7 | 6 |
| P4 | — | — | — | — | — | — | — | — | — |
| P5 | — | — | — | — | — | — | — | — | — |

## Agregados

| Métrica | Valor |
|---|---|
| Participantes con registro completo | 3/5 |
| T1 completada (con o sin ayuda) | 3/3 |
| T1 sin ayuda | **2/3** (67 %) |
| Tiempo T1 | mediana 70 s; RIC 67–95 s; rango 64–120 s |
| Nivel de ayuda | 0: 2 · 1: 1 · 2: 0 |
| Errores T1 | total 3; media 1,0 por participante |
| T2 auditoría | 3/3 |
| T3 trazabilidad | 3/3 |
| Facilidad percibida | mediana 7,0 / 7 |
| Confianza en el resultado | mediana 6,0 / 7 |

## Comentarios

- **P1:** Me parece un sistema que se ve limpio y que, si me acostumbro a usarlo, puede mejorar mucho mi flujo de trabajo.
- **P2:** Es un buen sistema; hay que pulir un poco cómo se muestra la información, pero es cómodo.
- **P3:** Muy intuitiva; me hará el trabajo más rápido.

> Revisar que los comentarios no contengan datos personales antes de publicarlos.

## Lectura

La tarea principal se completó sin ayuda en **2 de 3** casos (67 %), por debajo del umbral de 4 de 5. RNF-U-2 no se declara cumplido. Las fricciones se concentran en el contenido o etiquetado de las páginas y en la orientación inicial; se recomienda corregirlas y repetir la medición con 5 participantes.

## Cierre del estudio

El equipo cierra la medición con 3 de 5 sesiones por ahora. No se alcanza el umbral de 4 de 5 (2 de 3 sin ayuda; 67 %). Se declara como limitación del informe y se deja como trabajo futuro completar P4 y P5 después de corregir la interfaz.

## Límites del estudio

- Muestra pequeña y por conveniencia (5 participantes); no permite generalizar.
- Prototipo local con datos simulados, sin integraciones reales.
- Cambio de rol dentro de la misma sesión; en producción serían personas distintas.
- Una sesión por participante y posible efecto de aprendizaje.
- El moderador puede influir; por eso se registra el nivel de ayuda.
