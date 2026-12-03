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
        <div style="font-size: 0.9em; opacity: 0.75; margin-top: 0.45em" class="lp-service-status"></div>
    </div>`)

    $('body').append(html)

    service_indicator = $('<div class="lp-service-indicator" role="status" aria-live="polite"></div>').css({
        position: 'fixed',
        right: '1.2em',
        bottom: '1.2em',
        zIndex: 100000,
        maxWidth: 'min(90vw, 32em)',
        padding: '0.65em 1em',
        borderRadius: '0.45em',
        background: 'rgba(20, 22, 24, 0.92)',
        color: '#fff',
        fontSize: '0.9em',
        lineHeight: 1.4,
        boxShadow: '0 2px 12px rgba(0,0,0,0.3)',
        pointerEvents: 'none',
        display: 'none'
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

    // Keep the TorrServer state visible after the main Lampa splash disappears.
    if(service_indicator){
        clearTimeout(service_timer)
        service_indicator.text(message)

        if(service_pending){
            service_indicator.show()
        }
        else if(/запущен|уже запущен/i.test(message)){
            service_indicator.show()
            service_timer = setTimeout(()=>{
                service_indicator.fadeOut(300)
            },4000)
        }
        else if(message){
            // Keep errors visible so the user can tell why TorrServer is unavailable.
            service_indicator.show()
        }
        else{
            service_indicator.hide()
        }
    }

    if(!destroyed && html){
        html.find('.lp-service-status').text(message)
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