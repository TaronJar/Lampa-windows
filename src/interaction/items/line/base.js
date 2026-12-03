import Template from '../../template'
import Scroll from '../../scroll'
import Controller from '../../../core/controller'
import Layer from '../../../core/layer'
import Emit from '../../../utils/emit'
import Arrays from '../../../utils/arrays'
import Icon from './module/icon'

class Base extends Emit{
    constructor(data){
        super()

        Arrays.extend(data, {params: {}})

        Arrays.extend(data.params, {
            type: 'default',
            items: {
                mapping: 'line',
                align_left: false,
                view: 7
            },
            scroll: {
                horizontal: true,
                step: 300
            }
        })

        this.data    = data
        this.params  = data.params
        this.html    = Template.js('items_line', data)
        this.body    = this.html.find('.items-line__body')
        this.scroll  = new Scroll(data.params.scroll)
    }

    create(){
        this.scroll.onWheel = this.wheel.bind(this)

        this.html.addClass('items-line--type-' + this.params.type)

        if(!this.data.title && !this.has(Icon)) this.html.find('.items-line__head')?.remove()

        this.html.on('visible', ()=>{
            this.visible()
            requestAnimationFrame(()=>this.updateScrollArrows())
        })

        this.body.append(this.scroll.render(true))

        this.createScrollArrows()

        this.emit('create')
    }

    createScrollArrows(){
        if(!this.params.scroll.horizontal) return

        const arrows = document.createElement('div')
        arrows.className = 'items-line__arrows'

        const createArrow = (direction, label, icon) => {
            const button = document.createElement('button')
            button.type = 'button'
            button.className = 'items-line__arrow items-line__arrow--' + direction
            button.setAttribute('aria-label', label)
            button.innerHTML = icon

            button.addEventListener('click', (event)=>{
                event.preventDefault()
                event.stopPropagation()

                const viewport = this.scroll.vieport()
                const step = Math.max(240, Math.round(viewport.content * 0.8))

                this.scroll.wheel(direction === 'right' ? step : -step)
                this.updateScrollArrows()
            })

            arrows.appendChild(button)

            return button
        }

        this.scrollArrows = {
            left: createArrow('left', 'Прокрутить влево', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>'),
            right: createArrow('right', 'Прокрутить вправо', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>')
        }

        this.html.appendChild(arrows)

        this.scrollMutationObserver = new MutationObserver(()=>{
            requestAnimationFrame(()=>this.updateScrollArrows())
        })

        this.scrollMutationObserver.observe(this.html, {childList: true, subtree: true})

        if(typeof ResizeObserver !== 'undefined'){
            this.scrollResizeObserver = new ResizeObserver(()=>this.updateScrollArrows())
            this.scrollResizeObserver.observe(this.html)
            this.scrollResizeObserver.observe(this.scroll.render(true))
            this.scrollResizeObserver.observe(this.scroll.body(true))
            this.scrollResizeObserver.observe(this.scroll.body(true).parentElement)
        }
        this.scroll.render(true).addEventListener('mouseenter', ()=>this.updateScrollArrows())
        this.scroll.render(true).addEventListener('mouseleave', ()=>this.updateScrollArrows())
        this.scroll.render(true).addEventListener('scroll', ()=>this.updateScrollArrows())

        this.updateScrollArrows()
        requestAnimationFrame(()=>this.updateScrollArrows())
        requestAnimationFrame(()=>requestAnimationFrame(()=>this.updateScrollArrows()))
    }

    updateScrollArrows(){
        if(!this.scrollArrows) return

        const filled = this.scroll.isFilled()
        const atStart = Math.abs(this.scroll.position()) < 2
        const atEnd = this.scroll.isEnd()

        this.scrollArrows.left.disabled = !filled || atStart
        this.scrollArrows.right.disabled = !filled || atEnd
        this.html.classList.toggle('items-line--scrollable', filled)
    }

    wheel(step){
        if(!Controller.own(this)) this.toggle()

        Controller.enabled().controller[step > 0 ? 'right' : 'left']()

        this.emit('wheel')
    }

    visible(){
        this.emit('visible')

        Layer.visible(this.scroll.render(true))
    }

    toggle(){
        let controller = {
            link: this,
            toggle: ()=>{
                Controller.collectionSet(this.scroll.render(true))
                Controller.collectionFocus(this.last || false, this.scroll.render(true))

                this.emit('toggle')
            },
            right: ()=>{
                if(Navigator.canmove('right')) Navigator.move('right')
            },
            left: ()=>{
                if(Navigator.canmove('left')) Navigator.move('left')
                else this.emit('left')
            },
            down: this.emit.bind(this, 'down'),
            up: this.emit.bind(this, 'up'),
            back: this.emit.bind(this, 'back'),
        }

        this.emit('controller', controller)

        Controller.add('items_line', controller)

        Controller.toggle('items_line')
    }

    render(js){
        return js ? this.html : $(this.html)
    }

    destroy(){
        if(this.scrollMutationObserver) this.scrollMutationObserver.disconnect()
        if(this.scrollResizeObserver) this.scrollResizeObserver.disconnect()

        this.scroll.destroy()

        this.html.remove()

        this.emit('destroy')
    }
}

export default Base
