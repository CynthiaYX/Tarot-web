/** 仅提问页引用；分组可随时增删，不属于牌局或模型输入。 */
export interface InspirationGroup {
  readonly id: string
  readonly label: string
  readonly examples: readonly string[]
}

/** 默认展示这些分组的第一条示例。 */
export const FEATURED_GROUPS: readonly string[] = ['relationship', 'career', 'decision']

export const INSPIRATIONS: readonly InspirationGroup[] = [
  {
    id: 'relationship',
    label: '关系',
    examples: [
      '我们最近总约不到一起，我想多见几面，怎么开口才不像在催？',
      '朋友需要帮忙时，我怎么分辨自己是愿意答应，还是怕拒绝？',
      '家人对我的计划有不同意见，我想听听他们的顾虑，也想保留自己的决定，怎么谈？',
    ],
  },
  {
    id: 'career',
    label: '事业',
    examples: [
      '手上两个项目都在赶进度，我怎么跟主管商量先做哪个？',
      '收到同事的反馈后，怎样判断哪些部分值得吸收？',
      '换到新团队后，我很少在会上开口。有什么办法能让我自在一点？',
    ],
  },
  {
    id: 'personal-growth',
    label: '成长',
    examples: [
      '每次聊完天，我都会反复想自己有没有说错话。怎么才能放松点？',
      '我常常准备了很久却迟迟没有开始，是什么让我停在这一步？',
      '练习了很久却看不出进步，我还能从哪些地方辨认变化？',
    ],
  },
  {
    id: 'decision',
    label: '选择',
    examples: [
      '我想搬得离公司近些，又舍不得现在的街坊。怎么想清楚再决定？',
      '周末既想去看望家人，又想独处休息，该怎么权衡？',
      '两个课程都很吸引我，但只够时间学一个。除了兴趣，我还需要考虑什么？',
    ],
  },
  {
    id: 'general',
    label: '综合',
    examples: [
      '好不容易空出一个周末，我却闲不下来。我在着急什么？',
      '最近生活节奏乱了，我能先从哪件小事找回一点秩序？',
      '翻出几年前的日记，我突然有点失落。怎么理解这种感觉？',
    ],
  },
]
