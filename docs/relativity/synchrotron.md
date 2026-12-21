# 同步辐射与电子冷却

适用于经典超相对论电子群、无序磁场、非偏振的角平均辐射。每段可提供多个能量及俯仰角分箱。densityM3 已经对该箱积分，perpendicularFieldT 是共动系磁场强度乘俯仰角正弦。能谱与磁场由调用方指定。

```ts
import {coolSynchrotron, synchrotronMedium, integrateTransfer} from '@dajiaohuang/orbcraft/physics/relativity'
const bins = [{gamma:100, densityM3:1e12, perpendicularFieldT:1e-3}]
const out = new Float64Array(3)
integrateTransfer({
  medium:synchrotronMedium([bins]),
  rays:{rayOffsets:Uint32Array.of(0,1),pathM:Float64Array.of(1e8),redshift:Float64Array.of(1)},
  nuObsHz:Float64Array.of(1e9,1e11,1e13), out
})
// 独立的光学薄极限实验。自吸收显著时不能用它计算净冷却。
const cooled = coolSynchrotron(bins,1000)
```

参考 [Ghisellini 第四章](https://pages.astro.umd.edu/~rmushotz/ASTR480/Ghisellini_course_notes.pdf#page=70) 与[同步辐射吸收截面](https://arxiv.org/pdf/1609.04815#page=2)。使用 SI 单位，νc = 3eB⊥γ²/(4πm)，x = ν/νc。令 P₀ = √3 e³B⊥/(4πε₀mc)。每箱发射系数为 nP₀F(x)/(4π)，吸收系数为 nP₀x²K₅/₃(x)/(4πmγν²)。用 K 的双曲余弦积分表示交换积分次序，避免嵌套求积。x 小于 10⁻¹⁸ 使用首项渐近式，超过 750 的尾部截为零。

默认 offline 使用自适应求积。realtime 首次初始化约 48 KiB 的共享对数表，范围外回退求积。运行 `rtk proxy bun tools/benchmark-synchrotron.ts` 分别测量建表和稳态开销。样本误差不能外推到指数尾部或任意电子分布。

coolSynchrotron 解析积分固定俯仰角的 dγ/dt = −kγ²，输入共动秒，返回新粒子群与损失能量密度 J/m³。默认 γ 下限 10，越过下限抛错。它忽略再吸收、散射、粒子注入和磁场变化，不提供流体动量反馈。上例的粒子参数仅作演示。
