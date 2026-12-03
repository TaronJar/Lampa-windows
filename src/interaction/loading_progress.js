import Lang from '../core/lang'

let html
let service_indicator
let service_timer
let destroyed = false
let service_pending = false

/**
 * Отображает прогресс загрузки приложения
 * @returns {void}
 */
function init(){
    html = $(`<div style="position: fixed; left: 0; top: 50%; right: 0; z-index: 101; text-align: center; padding-top: 6em; padding-top: 13vh;">
        <div style="font-size: 1.5em; line-height: 1.6" class="lp-step"></div>
        <div style="font-size: 0.9em; opacity: 0.5" class="lp-status"></div>
    </div>`)

    $('body').append(html)

    $('<style>').text(`
        @keyframes lp-torrserver-spin {
            to { transform: rotate(360deg); }
        }

        .lp-service-spinner {
            width: 0.9em;
            height: 0.9em;
            flex: 0 0 0.9em;
            border: 2px solid rgba(255,255,255,0.25);
            border-top-color: #fff;
            border-radius: 50%;
            animation: lp-torrserver-spin 0.8s linear infinite;
        }

        @media (prefers-reduced-motion: reduce) {
            .lp-service-spinner { animation: none; }
        }
    `).appendTo('head')

    service_indicator = $('<div class="lp-service-indicator" role="status" aria-live="polite"><span class="lp-service-spinner" aria-hidden="true"></span><span class="lp-service-label"></span></div>').css({
        position: 'fixed',
        right: '1.2em',
        bottom: '1.2em',
        zIndex: 100000,
        display: 'none',
        alignItems: 'center',
        gap: '0.65em',
        maxWidth: 'min(90vw, 32em)',
        padding: '0.65em 1em',
        borderRadius: '0.45em',
        background: 'rgba(20, 22, 24, 0.92)',
        color: '#fff',
        fontSize: '0.9em',
        lineHeight: 1.4,
        boxShadow: '0 2px 12px rgba(0,0,0,0.3)',
        pointerEvents: 'none'
    })

    $('body').append(service_indicator)

    step(0)

    if(window.lampaDesktop && window.lampaDesktop.isDesktop){
        serviceStatus(window.lampaDesktop.getTorrServerStatus())
        window.lampaDesktop.onTorrServerStatus(serviceStatus)
    }
}

/**
 * Обновляет шаг загрузки
 * @param {number} position - номер шага
 */
function step(position){
    if(destroyed) return
    
    html.find('.lp-step').text(Lang.translate('loading_progress_step_' + position))

    console.log('LoadingProgress', 'step:', position, Lang.translate('loading_progress_step_' + position))
}

/**
 * Обновляет статус загрузки
 * @param {string} text - текст статуса
 */
function status(text){
    if(destroyed) return

    html.find('.lp-status').text(text)

    console.log('LoadingProgress', 'status:', text)
}

/**
 * Обновляет отдельный статус запуска TorrServer
 * @param {{text: string, pending: boolean}} status
 */
function serviceStatus(status){
    if(!status) return

    const message = status.text || ''
    service_pending = !!status.pending

    // Keep the TorrServer state visible in the main app, independently of the splash.
    if(service_indicator){
        clearTimeout(service_timer)
        service_indicator.find('.lp-service-label').text(service_pending ? 'Загрузка TorrServer' : message)
        service_indicator.find('.lp-service-spinner').toggle(service_pending)

        if(service_pending){
            service_indicator.css('display', 'flex').stop(true, true).show()
        }
        else if(/запущен|уже запущен/i.test(message)){
            service_indicator.css('display', 'flex').stop(true, true).show()
            service_timer = setTimeout(()=>{
                service_indicator.fadeOut(300)
            },4000)
        }
        else if(message){
            // Keep errors visible so the user can tell why TorrServer is unavailable.
            service_indicator.css('display', 'flex').stop(true, true).show()
        }
        else{
            service_indicator.hide()
        }
    }
}

/**
 * Проверяет, ожидается ли запуск TorrServer
 * @returns {boolean}
 */
function servicePending(){
    return service_pending
}

/**
 * Удаляет прогресс загрузки
 * @returns {void}
 */
function destroy(){
    destroyed = true

    html.remove()
}

export default {
    init,
    step,
    status,
    servicePending,
    destroy
}